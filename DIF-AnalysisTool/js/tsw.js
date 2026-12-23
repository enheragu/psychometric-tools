(function () {
  if (window.DIFTSWRunner) return;

  var PYTHON = `
import json
import numpy as np
from scipy.optimize import minimize
from scipy.stats import chi2 as _chi2
from scipy.special import roots_hermitenorm
try:
    from js import report_progress  # of the page
except ImportError:
    report_progress = lambda fits: None

def _holm_correction(p_vals):
    n = len(p_vals)
    if n == 0: return np.array([])
    order = np.argsort(p_vals)
    adj_p = np.zeros(n)
    run_max = 0.0
    for rank, idx in enumerate(order):
        val = p_vals[idx] * (n - rank)
        run_max = max(run_max, val)
        adj_p[idx] = min(1.0, run_max)
    return adj_p

# Fewer quadrature points for speed; 31 gives good accuracy for GRM
_QUAD_N = 31
_NODES, _WEIGHTS = roots_hermitenorm(_QUAD_N)
_WEIGHTS = _WEIGHTS / _WEIGHTS.sum()

# ── GRM utilities ─────────────────────────────────────────────────────────────

def _get_probs(a, b, theta, n_cats):
    Q = len(theta)
    if n_cats == 2:
        z = np.clip(-a * (theta - float(b[0])), -500.0, 500.0)
        P_1 = np.clip(1.0 / (1.0 + np.exp(z)), 1e-12, 1.0 - 1e-12)
        return np.vstack([1.0 - P_1, P_1])
    else:
        b_arr = np.asarray(b, dtype=float)
        z = np.clip(-a * (theta[None, :] - b_arr[:, None]), -500.0, 500.0)
        cum = 1.0 / (1.0 + np.exp(z))
        P_geq = np.vstack([np.ones((1, Q)), cum, np.zeros((1, Q))])
        return np.clip(P_geq[:-1] - P_geq[1:], 1e-12, 1.0)

def _expected_score(a, b, theta, min_cat, n_cats):
    P = _get_probs(a, b, theta, n_cats)
    cats = np.arange(min_cat, min_cat + n_cats, dtype=float)
    return (P.T * cats).sum(axis=1)

def _decode_params(v, n_cats):
    # 2PL: a is unrestricted (can be negative, matching mirt). GRM: a = exp(v[0]) > 0.
    if n_cats == 2:
        a = float(v[0])
    else:
        a = float(np.exp(np.clip(v[0], -5.0, 5.0)))
    b = np.zeros(n_cats - 1)
    b[0] = float(v[1])
    for i in range(1, n_cats - 1):
        b[i] = b[i - 1] + float(np.exp(np.clip(v[i + 1], -5.0, 5.0)))
    return a, b.tolist()

def _init_item_params(resp, n_cats, min_cat):
    K = n_cats
    arr = np.array(resp, dtype=float)
    if K == 2:
        # 2PL: a is direct (not log), b = logit(1-p). a=1.0 is a good start.
        p = float(np.clip(np.mean(arr >= (min_cat + 1)), 0.01, 0.99))
        b = float(np.log((1.0 - p) / p))
        return np.array([1.0, b])
    fracs = np.linspace(1.0 / K, 1.0 - 1.0 / K, K - 1)
    b0 = np.quantile(arr, fracs) - (min_cat + (K - 1) / 2.0)
    raw_b = np.zeros(K - 1)
    raw_b[0] = b0[0]
    for i in range(1, K - 1):
        raw_b[i] = np.log(max(float(b0[i] - b0[i - 1]), 0.01))
    return np.concatenate([[np.log(1.2)], raw_b])

# ── Parameter management ─────────────────────────────────────────────────────

def _nip(n_cats):
    return 1 + (n_cats - 1)

def _count_params(n_items, n_cats_list, n_groups, free_set):
    return (
        sum(_nip(K) for K in n_cats_list)
        + sum(_nip(n_cats_list[j]) for j in free_set) * (n_groups - 1)
        + 2 * (n_groups - 1)
    )

def _build_x0(responses_arr, n_items, n_cats_list, min_cats, n_groups, free_set, groups_arr=None):
    # For item params: use reference-group (g=0) responses when available.
    # This avoids bias from mixing groups with different latent distributions.
    if groups_arr is not None:
        ref_mask = groups_arr == 0
        ref_resp = responses_arr[ref_mask] if ref_mask.any() else responses_arr
    else:
        ref_resp = responses_arr

    parts = [
        _init_item_params(ref_resp[:, j].tolist(), n_cats_list[j], min_cats[j])
        for j in range(n_items)
    ]
    for j in sorted(free_set):
        init_j = _init_item_params(responses_arr[:, j].tolist(), n_cats_list[j], min_cats[j])
        for _ in range(n_groups - 1):
            parts.append(init_j.copy())

    # Estimate focal group mean from logit differences (much better than mu=0).
    if groups_arr is not None and n_groups > 1:
        logit_diffs = []
        for gi in range(1, n_groups):
            foc_mask = groups_arr == gi
            diffs = []
            for j in range(n_items):
                p_ref = np.clip(np.mean(ref_resp[:, j] >= min_cats[j] + 1), 0.02, 0.98)
                p_foc = np.clip(np.mean(responses_arr[foc_mask, j] >= min_cats[j] + 1), 0.02, 0.98)
                diffs.append(np.log(p_foc / (1 - p_foc)) - np.log(p_ref / (1 - p_ref)))
            mu_est = float(np.clip(np.median(diffs), -3.0, 3.0))
            logit_diffs.append(mu_est)
        for mu_est in logit_diffs:
            parts.append(np.array([mu_est, 0.0]))
    else:
        for _ in range(n_groups - 1):
            parts.append(np.array([0.0, 0.0]))

    return np.concatenate(parts)

def _extend_x0(base_x0, n_items, n_cats_list, n_groups, old_free_set, new_j):
    """Extend a fitted param vector to add free focal params for item new_j."""
    nip = [_nip(K) for K in n_cats_list]
    n_shared = sum(nip)
    old_sorted = sorted(old_free_set)
    old_free_size = sum(nip[j] * (n_groups - 1) for j in old_sorted)

    shared = base_x0[:n_shared]
    free_sec = base_x0[n_shared:n_shared + old_free_size]
    grp_sec = base_x0[n_shared + old_free_size:]

    item_off = sum(nip[:new_j])
    new_p = np.tile(shared[item_off:item_off + nip[new_j]], n_groups - 1)

    new_sorted = sorted(list(old_free_set) + [new_j])
    ins = new_sorted.index(new_j)

    free_parts = []
    off = 0
    for j2 in old_sorted:
        sz = nip[j2] * (n_groups - 1)
        free_parts.append(free_sec[off:off + sz])
        off += sz

    new_parts = free_parts[:ins] + [new_p] + free_parts[ins:]
    return np.concatenate([shared] + new_parts + [grp_sec])

def _shrink_x0(base_x0, pooled_x0, n_items, n_cats_list, n_groups, old_free_set, drop_j):
    """Remove the free focal params of item drop_j; its shared params start from pooled_x0."""
    nip = [_nip(K) for K in n_cats_list]
    n_shared = sum(nip)

    shared = base_x0[:n_shared].copy()
    item_off = sum(nip[:drop_j])
    shared[item_off:item_off + nip[drop_j]] = pooled_x0[item_off:item_off + nip[drop_j]]

    off = n_shared
    free_parts = []
    for j2 in sorted(old_free_set):
        sz = nip[j2] * (n_groups - 1)
        if j2 != drop_j:
            free_parts.append(base_x0[off:off + sz])
        off += sz
    return np.concatenate([shared] + free_parts + [base_x0[off:]])

def _extract_params_for_group(x0, n_items, n_cats_list, n_groups, free_set, g):
    nip = [_nip(K) for K in n_cats_list]
    free_sorted = sorted(free_set)
    off = 0
    shared = {}
    for j in range(n_items):
        shared[j] = _decode_params(x0[off:off + nip[j]], n_cats_list[j])
        off += nip[j]
    focal = {}
    for j in free_sorted:
        focal[j] = {}
        for gi in range(1, n_groups):
            focal[j][gi] = _decode_params(x0[off:off + nip[j]], n_cats_list[j])
            off += nip[j]
    return [focal[j][g] if (g > 0 and j in focal and g in focal[j]) else shared[j]
            for j in range(n_items)]

def _extract_group_params(x0, n_items, n_cats_list, n_groups, free_set):
    nip = [_nip(K) for K in n_cats_list]
    off = sum(nip) + sum(nip[j] * (n_groups - 1) for j in free_set)
    grps = [(0.0, 1.0)]
    for _ in range(1, n_groups):
        mu = float(x0[off])
        sigma = float(np.exp(np.clip(x0[off + 1], -3.0, 3.0)))
        grps.append((mu, sigma))
        off += 2
    return grps

# ── Joint log-likelihood ──────────────────────────────────────────────────────

def _neg_loglik_grad(x0, responses_arr, groups_arr, n_groups, n_items,
                     n_cats_list, min_cats, theta_base, weights_base, free_set):
    """Negative marginal log-likelihood and its analytic gradient (same parametrisation
    as _decode_params). The gradient spares L-BFGS-B one likelihood per parameter."""
    nip = [_nip(K) for K in n_cats_list]
    free_sorted = sorted(free_set)
    # Slot (start offset) of the parameters each group uses for each item.
    shared_off, off = [], 0
    for j in range(n_items):
        shared_off.append(off)
        off += nip[j]
    focal_off = {}
    for j in free_sorted:
        for gi in range(1, n_groups):
            focal_off[(j, gi)] = off
            off += nip[j]
    grp_off = off
    grad = np.zeros(len(x0))
    log_w = np.log(np.maximum(weights_base, 1e-300))
    total_ll = 0.0
    for g in range(n_groups):
        if g == 0:
            mu_g, ls_g = 0.0, 0.0
        else:
            mu_g, ls_g = float(x0[grp_off + 2 * (g - 1)]), float(x0[grp_off + 2 * (g - 1) + 1])
        sigma_g = float(np.exp(np.clip(ls_g, -3.0, 3.0)))
        theta_g = mu_g + sigma_g * theta_base
        mask_g = groups_arr == g
        if not np.any(mask_g):
            continue
        resp_g = responses_arr[mask_g]
        N_g, Q = resp_g.shape[0], len(theta_g)
        items = []
        log_lik = np.zeros((N_g, Q))
        for j in range(n_items):
            K = n_cats_list[j]
            o = focal_off.get((j, g), shared_off[j]) if g > 0 else shared_off[j]
            v = x0[o:o + nip[j]]
            a, b = _decode_params(v, K)
            P = _get_probs(a, b, theta_g, K)
            resp_j = np.clip(np.array(resp_g[:, j], dtype=int) - min_cats[j], 0, K - 1)
            log_lik += np.log(P[resp_j, :])
            items.append((j, K, o, v, a, np.asarray(b, dtype=float), P, resp_j))
        log_joint = log_lik + log_w[None, :]
        mx = log_joint.max(axis=1, keepdims=True)
        marg = np.log(np.exp(log_joint - mx).sum(axis=1)) + mx[:, 0]
        total_ll += marg.sum()
        post = np.exp(log_joint - marg[:, None])          # posterior over nodes, N_g x Q
        d_theta = np.zeros(Q)                              # dLL/dtheta at each node
        for j, K, o, v, a, b, P, resp_j in items:
            r = np.zeros((K, Q))                           # expected count per category and node
            np.add.at(r, resp_j, post)
            z = -a * (theta_g[None, :] - b[:, None])
            cum = 1.0 / (1.0 + np.exp(np.clip(z, -500.0, 500.0)))   # P(X >= k+1), (K-1) x Q
            s = cum * (1.0 - cum) * (np.abs(z) < 500.0)
            if K == 2:
                # P = [1 - P1, P1] with P1 clipped to [1e-12, 1 - 1e-12]
                live = (cum[0] > 1e-12) & (cum[0] < 1.0 - 1e-12)
                h = ((r[1] / P[1] - r[0] / P[0]) * s[0] * live)[None, :]
            else:
                P_geq = np.vstack([np.ones((1, Q)), cum, np.zeros((1, Q))])
                live = (P_geq[:-1] - P_geq[1:]) > 1e-12
                gc = np.where(live, r / P, 0.0)            # dLL/dP_c
                h = (gc[1:] - gc[:-1]) * s                 # dLL/dcum_k times its slope term
            d_a = float(np.sum(h * (theta_g[None, :] - b[:, None])))
            d_b = -a * h.sum(axis=1)                       # dLL/db_k
            d_theta += a * h.sum(axis=0)
            if K == 2:
                grad[o] -= d_a
                grad[o + 1] -= d_b[0]
            else:
                grad[o] -= d_a * a * (abs(v[0]) < 5.0)
                grad[o + 1] -= d_b.sum()
                for i in range(1, K - 1):
                    grad[o + 1 + i] -= np.exp(np.clip(v[i + 1], -5.0, 5.0)) * d_b[i:].sum() * (abs(v[i + 1]) < 5.0)
        if g > 0:
            go = grp_off + 2 * (g - 1)
            grad[go] -= d_theta.sum()
            grad[go + 1] -= float(np.dot(d_theta, sigma_g * theta_base)) * (abs(ls_g) < 3.0)
    return -total_ll, grad

def _build_bounds(n_items, n_cats_list, n_groups, free_set):
    bds = []
    for j in range(n_items):
        if n_cats_list[j] == 2:
            bds.append((-5.0, 5.0))              # a direct, unrestricted 2PL
        else:
            bds.append((np.log(0.05), np.log(4.0)))  # log_a for GRM
        bds.append((-15.0, 15.0))                # b0
        for _ in range(n_cats_list[j] - 2):
            bds.append((-6.0, 6.0))              # log(Δb) for GRM
    for j in sorted(free_set):
        if n_cats_list[j] == 2:
            bds.append((-5.0, 5.0))
        else:
            bds.append((np.log(0.05), np.log(4.0)))
        bds.append((-15.0, 15.0))
        for _ in range(n_cats_list[j] - 2):
            bds.append((-6.0, 6.0))
    for _ in range(n_groups - 1):
        bds.append((-3.0, 3.0))   # mu_focal
        bds.append((-1.5, 1.5))   # log_sigma_focal → sigma ∈ (0.22, 4.48)
    return bds

def _em_warmup(responses_arr, groups_arr, n_items, n_cats_list, min_cats,
               theta_base, weights_base, n_groups, maxiter=40, tol=1e-4):
    """EM for the fully-invariant multigroup model.
    Returns (neg_ll, x0) in _fit_model format, ready to polish with L-BFGS-B.
    EM monotonically increases LL so it escapes local minima that L-BFGS-B gets stuck in."""
    Q = len(theta_base)
    ref_mask = groups_arr == 0

    # Initialise focal group params from logit differences
    mu = np.zeros(n_groups)
    sigma = np.ones(n_groups)
    item_logit_diffs = np.zeros((n_groups, n_items))
    for gi in range(1, n_groups):
        foc_mask = groups_arr == gi
        diffs = []
        for j in range(n_items):
            p_ref = float(np.clip(np.mean(responses_arr[ref_mask, j] >= min_cats[j]+1), 0.02, 0.98))
            p_foc = float(np.clip(np.mean(responses_arr[foc_mask, j] >= min_cats[j]+1), 0.02, 0.98))
            d = np.log(p_foc/(1-p_foc)) - np.log(p_ref/(1-p_ref))
            diffs.append(d)
            item_logit_diffs[gi, j] = d
        mu[gi] = float(np.clip(np.median(diffs), -3.0, 3.0))

    # Initialise item params: for binary items with paradoxical pattern (logit diff opposes
    # mu_foc), use the analytical 2PL solution (a = d/mu_foc, b = -logit_ref/a) as starting
    # point. This avoids the wrong-sign local minimum that standard a=±1 init falls into.
    a = np.ones(n_items)
    b = np.zeros(n_items)
    for j in range(n_items):
        p = float(np.clip(np.mean(responses_arr[ref_mask, j] >= min_cats[j] + 1), 0.02, 0.98))
        logit_ref = float(np.log(p / (1.0 - p)))
        b[j] = -logit_ref  # = log((1-p)/p), correct for a=+1
        if n_cats_list[j] == 2 and n_groups > 1 and abs(mu[1]) > 0.1:
            d = item_logit_diffs[1, j]
            if mu[1] * d < 0:
                # Analytical solution given observed p_ref, p_foc, and estimated mu_foc
                a_anal = d / mu[1]
                b_anal = -logit_ref / a_anal
                a[j] = float(np.clip(a_anal, -5.0, 5.0))
                b[j] = float(np.clip(b_anal, -15.0, 15.0))

    prev_ll = -np.inf
    for _ in range(maxiter):
        # ── E-step ───────────────────────────────────────────────────────────
        R_jgq = np.zeros((n_items, n_groups, Q))  # expected # at top category
        N_gq = np.zeros((n_groups, Q))             # expected # respondents
        total_ll = 0.0
        for g in range(n_groups):
            theta_g = mu[g] + sigma[g] * theta_base
            mask_g = groups_arr == g
            if not mask_g.any(): continue
            resp_g = responses_arr[mask_g]
            resp_int = np.clip(resp_g - np.array(min_cats)[None, :],
                               0, np.array(n_cats_list)[None, :] - 1).astype(int)
            # P_jq: probability of max category for item j at quadrature point q
            P_jq = np.zeros((n_items, Q))
            for j in range(n_items):
                P_jq[j] = np.clip(1.0/(1.0+np.exp(-a[j]*(theta_g - b[j]))), 1e-12, 1-1e-12)
            log_lik_g = np.zeros((resp_g.shape[0], Q))
            for j in range(n_items):
                top = n_cats_list[j] - 1
                y_j = resp_int[:, j]
                log_lik_g += np.where(y_j[:, None] == top,
                                      np.log(P_jq[j][None, :]),
                                      np.log(1.0 - P_jq[j][None, :]))
            log_joint = log_lik_g + np.log(np.maximum(weights_base, 1e-300))[None, :]
            mx = log_joint.max(axis=1, keepdims=True)
            post = np.exp(log_joint - mx)
            post_sum = post.sum(axis=1, keepdims=True)
            post /= post_sum
            total_ll += (np.log(post_sum[:, 0]) + mx[:, 0]).sum()
            N_gq[g] = post.sum(axis=0)
            for j in range(n_items):
                top = n_cats_list[j] - 1
                R_jgq[j, g] = ((resp_int[:, j] == top)[:, None] * post).sum(axis=0)
        if abs(total_ll - prev_ll) < tol:
            break
        prev_ll = total_ll
        # ── M-step: group params ──────────────────────────────────────────────
        for gi in range(1, n_groups):
            theta_gi = mu[gi] + sigma[gi] * theta_base
            n_q = N_gq[gi]; s = n_q.sum()
            if s > 0:
                mu_new = float(np.dot(theta_gi, n_q) / s)
                var_new = float(np.dot((theta_gi - mu_new)**2, n_q) / s)
                mu[gi] = float(np.clip(mu_new, -3.0, 3.0))
                sigma[gi] = float(np.clip(np.sqrt(max(var_new, 0.04)), 0.2, 5.0))
        # ── M-step: item params (one item at a time, much faster) ─────────────
        for j in range(n_items):
            binary = n_cats_list[j] == 2
            def neg_item_ll(params, j=j, binary=binary):
                a_j = float(params[0]) if binary else float(np.exp(np.clip(params[0], np.log(0.05), np.log(4.0))))
                b_j = float(params[1])
                ll = 0.0
                for g in range(n_groups):
                    theta_g = mu[g] + sigma[g] * theta_base
                    P = np.clip(1.0/(1.0+np.exp(-a_j*(theta_g-b_j))), 1e-12, 1-1e-12)
                    ll += (R_jgq[j,g]*np.log(P) + (N_gq[g]-R_jgq[j,g])*np.log(1-P)).sum()
                return -ll
            a_bnd = [(-5.0, 5.0)] if binary else [(np.log(0.05), np.log(4.0))]
            x0_j = [a[j] if binary else np.log(max(a[j], 0.05)), b[j]]
            res_j = minimize(neg_item_ll, x0_j, method='L-BFGS-B',
                             bounds=a_bnd + [(-15.0, 15.0)],
                             options={'maxiter': 30, 'ftol': 1e-6})
            if np.isfinite(res_j.fun):
                if binary:
                    a[j] = float(np.clip(res_j.x[0], -5.0, 5.0))
                else:
                    a[j] = float(np.exp(np.clip(res_j.x[0], np.log(0.05), np.log(4.0))))
                b[j] = float(np.clip(res_j.x[1], -15.0, 15.0))

    # Convert EM solution to _fit_model x0 format (binary: direct a; GRM: log_a)
    parts = []
    for j in range(n_items):
        if n_cats_list[j] == 2:
            parts.append([a[j], b[j]])
        else:
            # The EM only models the top category: keep its slope, thresholds start from the data.
            init_j = _init_item_params(responses_arr[ref_mask, j].tolist(), n_cats_list[j], min_cats[j])
            init_j[0] = np.log(max(a[j], 0.05))
            parts.append(init_j)
    for gi in range(1, n_groups):
        parts.append([mu[gi], np.log(np.clip(sigma[gi], 0.22, 4.48))])
    return -total_ll, np.concatenate([np.array(p) for p in parts])

def _fit_model(responses_arr, groups_arr, n_groups, n_items, n_cats_list, min_cats,
               theta_base, weights_base, free_set=None, x0=None, maxiter=300, ftol=1e-7):
    if free_set is None:
        free_set = set()
    if x0 is None:
        x0 = _build_x0(responses_arr, n_items, n_cats_list, min_cats, n_groups, free_set, groups_arr)
    bds = _build_bounds(n_items, n_cats_list, n_groups, free_set)
    try:
        res = minimize(
            _neg_loglik_grad, x0,
            args=(responses_arr, groups_arr, n_groups, n_items, n_cats_list, min_cats,
                  theta_base, weights_base, free_set),
            jac=True,
            method='L-BFGS-B',
            bounds=bds,
            options={'maxiter': maxiter, 'ftol': ftol, 'gtol': 1e-4},
        )
        return float(res.fun), res.x, bool(res.success)
    except Exception:
        return float('inf'), x0, False

def _sabic(neg_ll, n_params, N):
    return 2.0 * neg_ll + n_params * float(np.log((N + 2.0) / 24.0))

# ── EAP scoring ───────────────────────────────────────────────────────────────

def _eap_scores(responses, item_params, min_cats, n_cats_list, theta_g, weights_g):
    N, J = responses.shape
    Q = len(theta_g)
    log_lik = np.zeros((N, Q))
    for j, (a_j, b_j) in enumerate(item_params):
        P = _get_probs(a_j, b_j, theta_g, n_cats_list[j])
        resp_j = np.clip(
            np.array(responses[:, j], dtype=int) - min_cats[j], 0, n_cats_list[j] - 1
        )
        log_lik += np.log(P[resp_j, :])
    log_joint = log_lik + np.log(np.maximum(weights_g, 1e-300))[None, :]
    mx = log_joint.max(axis=1, keepdims=True)
    post = np.exp(log_joint - mx)
    post /= post.sum(axis=1, keepdims=True)
    return post @ theta_g

# ── empirical_ES ──────────────────────────────────────────────────────────────

def _cohen_d(v1, v2):
    v1, v2 = np.asarray(v1, dtype=float), np.asarray(v2, dtype=float)
    n1, n2 = len(v1), len(v2)
    if n1 < 2 or n2 < 2:
        return 0.0
    pooled_var = ((n1 - 1) * np.var(v1, ddof=1) + (n2 - 1) * np.var(v2, ddof=1)) / (n1 + n2 - 2)
    return float((np.mean(v1) - np.mean(v2)) / np.sqrt(max(pooled_var, 1e-10)))

def _empirical_es(params_ref, params_foc, theta_eap_foc, theta_norm, w_norm, min_cats, n_cats_list, item_names):
    J = len(item_names)
    E_ref_obs = np.array([_expected_score(a, b, theta_eap_foc, min_cats[j], n_cats_list[j])
                          for j, (a, b) in enumerate(params_ref)])
    E_foc_obs = np.array([_expected_score(a, b, theta_eap_foc, min_cats[j], n_cats_list[j])
                          for j, (a, b) in enumerate(params_foc)])
    E_ref_nrm = np.array([_expected_score(a, b, theta_norm, min_cats[j], n_cats_list[j])
                          for j, (a, b) in enumerate(params_ref)])
    E_foc_nrm = np.array([_expected_score(a, b, theta_norm, min_cats[j], n_cats_list[j])
                          for j, (a, b) in enumerate(params_foc)])

    def _max_d_obs(diff):
        idx = int(np.argmax(np.abs(diff)))
        return float(theta_eap_foc[idx]), float(diff[idx])

    item_es = []
    for j in range(J):
        d_obs = E_foc_obs[j] - E_ref_obs[j]
        d_nrm = E_foc_nrm[j] - E_ref_nrm[j]
        th_md, md = _max_d_obs(d_obs)
        item_es.append({
            'item': item_names[j],
            'SIDS': float(np.mean(d_obs)),
            'UIDS': float(np.mean(np.abs(d_obs))),
            'SIDN': float(np.dot(d_nrm, w_norm)),
            'UIDN': float(np.dot(np.abs(d_nrm), w_norm)),
            'ESSD': _cohen_d(E_foc_obs[j], E_ref_obs[j]),
            'theta_maxD': th_md,
            'maxD': md,
            'mean_ES_foc': float(np.mean(E_foc_obs[j])),
            'mean_ES_ref': float(np.mean(E_ref_obs[j])),
        })

    ETS_foc = E_foc_obs.sum(axis=0)
    ETS_ref = E_ref_obs.sum(axis=0)
    ETS_diff = ETS_foc - ETS_ref
    ETS_foc_n = E_foc_nrm.sum(axis=0)
    ETS_ref_n = E_ref_nrm.sum(axis=0)
    ETS_diff_n = ETS_foc_n - ETS_ref_n

    idx_test = int(np.argmax(np.abs(ETS_diff)))
    test_es = {
        'STDS': float(sum(r['SIDS'] for r in item_es)),
        'UTDS': float(sum(r['UIDS'] for r in item_es)),
        'UETSDS': float(np.mean(np.abs(ETS_diff))),
        'ETSSD': _cohen_d(ETS_foc, ETS_ref),
        'Starks_DTFR': float(np.dot(ETS_diff_n, w_norm)),
        'UDTFR': float(sum(r['UIDN'] for r in item_es)),   # by item, so they do not cancel out as in UETSDN
        'UETSDN': float(np.dot(np.abs(ETS_diff_n), w_norm)),
        'theta_maxD_test': float(theta_eap_foc[idx_test]),
        'test_maxD': float(ETS_diff[idx_test]),
    }
    return item_es, test_es

# ── Main ──────────────────────────────────────────────────────────────────────

def analyze(payload_json):
    payload = json.loads(payload_json)
    item_names = payload['item_names']
    responses_dict = payload['responses']
    groups = np.array(payload['groups'], dtype=int)
    dimension = payload.get('dimension', None)
    p_thr = float(payload.get('p_threshold', 0.05))
    mh_anchor_names = payload.get('anchor_items', None)

    n_items = len(item_names)
    responses_arr = np.full((len(groups), n_items), np.nan)
    for j, name in enumerate(item_names):
        vals = responses_dict.get(name, [])
        for i in range(min(len(groups), len(vals))):
            if vals[i] is not None:
                responses_arr[i, j] = float(vals[i])

    valid = ~np.isnan(responses_arr).any(axis=1)
    responses_arr = responses_arr[valid]
    groups_arr = groups[valid]
    N = len(groups_arr)

    n_cats_list, min_cats = [], []
    for j in range(n_items):
        v = responses_arr[:, j]
        min_c = int(np.min(v))
        min_cats.append(min_c)
        n_cats_list.append(max(2, int(np.max(v)) - min_c + 1))

    unique_g = sorted(int(x) for x in np.unique(groups_arr))
    g_map = {g: i for i, g in enumerate(unique_g)}
    groups_arr = np.array([g_map[int(g)] for g in groups_arr], dtype=int)
    n_groups = len(unique_g)

    if n_groups < 2:
        return json.dumps({'error': 'need_two_groups', 'dimension': dimension})

    # MH-anchored mode: when the caller supplies a non-DIF item list (e.g. from a
    # prior Mantel-Haenszel screen), treat those as fixed anchors and skip the
    # anchor selection. Mirrors the R workflow in
    # mirt::multipleGroup(invariance=c(anchor_items, 'free_means', 'free_variances')).
    mh_anchors = None
    if mh_anchor_names and isinstance(mh_anchor_names, list):
        anchor_set_names = set(mh_anchor_names)
        cand = {j for j, name in enumerate(item_names) if name in anchor_set_names}
        if 0 < len(cand) < n_items:
            mh_anchors = cand

    theta_base, weights_base = _NODES, _WEIGHTS

    # ── Step 1: Fit fully-constrained (invariant) model ──────────────────────
    _, em_x0 = _em_warmup(responses_arr, groups_arr, n_items, n_cats_list, min_cats,
                           theta_base, weights_base, n_groups)
    inv_ll, inv_x0, _ = _fit_model(
        responses_arr, groups_arr, n_groups, n_items, n_cats_list, min_cats,
        theta_base, weights_base, free_set=set(), x0=em_x0, maxiter=200)

    all_items = set(range(n_items))
    df_item = [_nip(K) * (n_groups - 1) for K in n_cats_list]

    # Fitted models, keyed by the set of items whose parameters are equal across groups.
    fits = {frozenset(all_items): (inv_ll, inv_x0)}

    def _fit_constrained(constrained, make_x0):
        key = frozenset(constrained)
        if key not in fits:
            ll, x, _ = _fit_model(
                responses_arr, groups_arr, n_groups, n_items, n_cats_list, min_cats,
                theta_base, weights_base, free_set=all_items - key, x0=make_x0(), maxiter=200)
            fits[key] = (ll, x)
            report_progress(len(fits))
        return fits[key]

    def _with_constrained(constrained, j):
        """Model with item j also constrained, warm-started from the fitted model of the given constrained set."""
        base_x0, free = fits[frozenset(constrained)][1], all_items - set(constrained)
        return _fit_constrained(set(constrained) | {j}, lambda: _shrink_x0(
            base_x0, inv_x0, n_items, n_cats_list, n_groups, free, j))

    def _with_freed(constrained, j):
        """Model with item j freed, warm-started from the fitted model of the given constrained set."""
        base_x0, free = fits[frozenset(constrained)][1], all_items - set(constrained)
        return _fit_constrained(set(constrained) - {j}, lambda: _extend_x0(
            base_x0, n_items, n_cats_list, n_groups, free, j))

    def _anchor_tests(anchor, untested=None):
        """LR test of each item given an anchor, as mirt's DIF with scheme='add' and 'drop':
        items outside the anchor are constrained one at a time and anchor items are freed
        one at a time. The p-values are Holm-adjusted across the tested items."""
        anchor = set(anchor)
        anc_ll = fits[frozenset(anchor)][0]
        n_anc = _count_params(n_items, n_cats_list, n_groups, all_items - anchor)
        stats = {}
        for j in range(n_items):
            if j == untested:
                continue
            if j in anchor:
                ll_c, ll_f, n_c = anc_ll, _with_freed(anchor, j)[0], n_anc
            else:
                ll_c, ll_f, n_c = _with_constrained(anchor, j)[0], anc_ll, n_anc - df_item[j]
            X2 = max(0.0, 2.0 * (ll_c - ll_f))
            stats[j] = {'X2': X2, 'df': int(df_item[j]), 'p_raw': float(_chi2.sf(X2, df=df_item[j])),
                        'delta_SABIC': _sabic(ll_c, n_c, N) - _sabic(ll_f, n_c + df_item[j], N)}
        tested = sorted(stats)
        adj_p = _holm_correction([stats[j]['p_raw'] for j in tested])
        for idx, j in enumerate(tested):
            stats[j]['p_adj'] = float(adj_p[idx])
        return stats

    first_anchor = None
    selection = None
    if mh_anchors is not None:
        # ── Steps 2-4 with MH anchors: test each item against the anchored model ──
        anchor = set(mh_anchors)
        current_dif = all_items - anchor

        def _mh_x0():
            x0, freed = inv_x0, set()
            for j in sorted(current_dif):
                x0 = _extend_x0(x0, n_items, n_cats_list, n_groups, freed, j)
                freed = freed | {j}
            return x0

        _fit_constrained(anchor, _mh_x0)
        stats = _anchor_tests(anchor)
        iterations = 0
    else:
        # ── Step 2: auxiliary tests with each item as the single anchor ───────────
        # Kopf, Zeileis & Strobl (2015b), tests of type II: aux_p[l, j] is the p-value
        # of item j with item l as the only anchor (unadjusted, as in the paper).
        def _single_anchor_x0(l):
            x0, freed = inv_x0, set()
            for j in range(n_items):
                if j != l:
                    x0 = _extend_x0(x0, n_items, n_cats_list, n_groups, freed, j)
                    freed = freed | {j}
            return x0

        aux_p = np.full((n_items, n_items), np.nan)
        for l in range(n_items):
            ll_l = _fit_constrained({l}, lambda l=l: _single_anchor_x0(l))[0]
            for j in range(n_items):
                if j != l:
                    X2 = max(0.0, 2.0 * (_with_constrained({l}, j)[0] - ll_l))
                    aux_p[l, j] = float(_chi2.sf(X2, df=df_item[j]))

        # ── Step 3: MPT ranking (mean p-value threshold) ──────────────────────────
        # Threshold: the ceil(k/2)-th largest mean p-value. Criterion: how many of the
        # item's p-values exceed it. Ties are broken by the larger mean p-value (the paper
        # breaks them at random) and then by item order, so results are reproducible.
        others = [[l for l in range(n_items) if l != j] for j in range(n_items)]
        mean_p = [float(np.mean(aux_p[others[j], j])) if others[j] else 1.0 for j in range(n_items)]
        threshold = sorted(mean_p, reverse=True)[int(np.ceil(0.5 * n_items)) - 1]
        criterion = [int(np.sum(aux_p[others[j], j] > threshold)) for j in range(n_items)]
        ranking = sorted(range(n_items), key=lambda j: (-criterion[j], -mean_p[j], j))
        selection = {
            'method': 'forward-MPT', 'threshold': float(threshold),
            'ranking': [item_names[j] for j in ranking],
            'criterion': {item_names[j]: criterion[j] for j in range(n_items)},
            'mean_p': {item_names[j]: mean_p[j] for j in range(n_items)},
        }

        # ── Step 4: iterative forward anchor ──────────────────────────────────────
        # Start with the first item of the ranking as the only anchor and add the next one
        # while the anchor is shorter than the number of items without significant DIF
        # (Holm-adjusted). The first anchor item is declared DIF-free and is not tested.
        first_anchor = ranking[0]
        anchor_seq = [first_anchor]
        iterations = 0
        while True:
            iterations += 1
            stats = _anchor_tests(anchor_seq, untested=first_anchor)
            presumed_free = sum(1 for st in stats.values() if st['p_adj'] >= p_thr)
            if len(anchor_seq) < presumed_free:
                anchor_seq.append(ranking[len(anchor_seq)])
            else:
                break
        anchor = set(anchor_seq)
        current_dif = {j for j, st in stats.items() if st['p_adj'] < p_thr}

    converged = True
    all_dif = len(current_dif) == n_items
    item_stats = [None] * n_items
    for j, st in stats.items():
        item_stats[j] = st
    if first_anchor is not None:
        item_stats[first_anchor] = {'X2': None, 'df': None, 'p_adj': None, 'delta_SABIC': None}

    # ── Step 5: final model ───────────────────────────────────────────────────
    # Every item without DIF is constrained and every DIF item is freed, anchor items
    # included. This model gives the parameters and the effect sizes.
    def _final_x0():
        x0, constrained = fits[frozenset(anchor)][1], set(anchor)
        for j in sorted(anchor & current_dif):
            x0 = _extend_x0(x0, n_items, n_cats_list, n_groups, all_items - constrained, j)
            constrained = constrained - {j}
        for j in sorted(all_items - current_dif - anchor):
            x0 = _shrink_x0(x0, inv_x0, n_items, n_cats_list, n_groups, all_items - constrained, j)
            constrained = constrained | {j}
        return x0

    anc_ll, anc_x0 = _fit_constrained(all_items - current_dif, _final_x0)

    params_ref = _extract_params_for_group(anc_x0, n_items, n_cats_list, n_groups, current_dif, 0)
    params_foc = _extract_params_for_group(anc_x0, n_items, n_cats_list, n_groups, current_dif, 1)
    grp_params = _extract_group_params(anc_x0, n_items, n_cats_list, n_groups, current_dif)
    mu_foc, sigma_foc = grp_params[1]

    # ── Step 6: EAP scores for focal group ────────────────────────────────────
    foc_mask = groups_arr == 1
    foc_resp = responses_arr[foc_mask]
    theta_foc_grid = mu_foc + sigma_foc * theta_base
    theta_eap = _eap_scores(foc_resp, params_foc, min_cats, n_cats_list, theta_foc_grid, weights_base)

    foc_mean_obs = float(np.mean(theta_eap))
    theta_norm = np.linspace(-6.0, 6.0, 61)
    dens = np.exp(-0.5 * ((theta_norm - foc_mean_obs) ** 2)) / np.sqrt(2.0 * np.pi)
    w_norm = dens / dens.sum()

    # ── Step 7: empirical_ES ──────────────────────────────────────────────────
    item_es, test_es = _empirical_es(
        params_ref, params_foc, theta_eap, theta_norm, w_norm, min_cats, n_cats_list, item_names)

    for j in range(n_items):
        st = item_stats[j]
        item_es[j].update({
            'X2': st['X2'], 'df': st['df'], 'p': st['p_adj'],
            'delta_SABIC': st['delta_SABIC'],
            'dif': j in current_dif, 'variant': j in current_dif,
            'a_ref': float(params_ref[j][0]), 'b_ref': [float(x) for x in params_ref[j][1]],
            'a_foc': float(params_foc[j][0]), 'b_foc': [float(x) for x in params_foc[j][1]],
        })

    return json.dumps({
        'results': item_es, 'all_dif': all_dif, 'iterations': iterations, 'converged': converged,
        'dimension': dimension,
        'anchor_items': ([item_names[j] for j in anchor_seq] if mh_anchors is None
                         else [item_names[j] for j in range(n_items) if j not in current_dif]),
        'first_anchor': item_names[first_anchor] if first_anchor is not None else None,
        'anchor_selection': selection,
        'mh_anchored': mh_anchors is not None,
        'test_level': test_es if not all_dif else None,
        'group_params': [{'mu': float(g[0]), 'sigma': float(g[1])} for g in grp_params],
        'message': 'all_items_dif' if all_dif else None,
    })
`;

  // Models that a dimension of k items fits at least, to know how far it has got. With the anchors of MH, the anchored
  // model and one per item; without them, one per item as the only anchor and one per pair of items, and some more while
  // the anchor grows, which are not known beforehand.
  function expectedFits(k, isAnchored) {
    return isAnchored ? 2 + k : 1 + k + k * (k - 1) / 2 + k;
  }

  // The dimensions run at the same time, as many as engines. onProgress(fraction, fits, dims) says how much of the work
  // is done, how many models have been fitted, and which dimensions are not finished.
  function runAll(payload, dims, anchorsByDim, onProgress) {
    var names = Object.keys(dims);
    var fits = {};
    var finished = {};

    function report() {
      var total = 0;
      var fraction = 0;
      names.forEach(function (dim) {
        var isAnchored = anchorsByDim[dim].length > 0 && anchorsByDim[dim].length < dims[dim].length;
        total += fits[dim];
        fraction += finished[dim] ? 1 : Math.min(.95, fits[dim] / expectedFits(dims[dim].length, isAnchored));
      });
      onProgress(fraction / names.length, total, names.filter(function (dim) { return !finished[dim]; }));
    }

    names.forEach(function (dim) { fits[dim] = 0; });
    return window.DIFWorkers.load(Math.min(names.length, window.DIFWorkers.maxWorkers())).then(function () {
      report();
      return Promise.all(names.map(function (dim) {
        var dimPayload = window.DIFData.dimensionPayload(payload, dims, dim);
        // The items that MH found free of DIF are the anchors. With all of them, or none, TSW looks for its own.
        dimPayload.anchor_items = anchorsByDim[dim];
        return window.DIFWorkers.run('tsw', dimPayload, function (count) {
          fits[dim] = count;
          report();
        }).then(function (result) {
          finished[dim] = true;
          if (Object.keys(finished).length < names.length) report();
          return result;
        });
      }));
    });
  }

  window.DIFTSWRunner = { PYTHON: PYTHON, runAll: runAll };
})();
