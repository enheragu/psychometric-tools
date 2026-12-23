(function () {
  if (window.DIFMHRunner) return;

  var PYTHON = `
import json, numpy as np
from scipy.stats import chi2 as _chi2

def _holm_correction(p_arr):
    """Holm-Bonferroni step-down correction."""
    n = len(p_arr)
    if n == 0:
        return np.array([], dtype=float)
    order = np.argsort(p_arr)
    result = np.ones(n)
    run_max = 0.0
    for rank, idx in enumerate(order):
        c = float((n - rank) * p_arr[idx])
        run_max = max(run_max, c)
        result[idx] = min(1.0, run_max)
    return result

# Respondents of the smaller group from which each score is a stratum of its own (thin matching)
THIN_MIN = 200

def _match(scores, n_strata):
    """Stratum of each respondent, given as its value on the score scale. Thin matching (n_strata
    None): the score itself. Thick matching (Donoghue & Allen, 1993): up to n_strata strata of about
    equal frequency, each with the mean score of its members. Equal scores are never separated."""
    if n_strata is None:
        return scores
    _, idx, counts = np.unique(scores, return_inverse=True, return_counts=True)
    middle  = (np.cumsum(counts) - counts / 2.0) / len(scores)
    stratum = np.minimum((middle * n_strata).astype(int), n_strata - 1)[idx]
    sizes   = np.bincount(stratum)
    means   = np.bincount(stratum, weights=scores) / np.maximum(sizes, 1)
    return means[stratum]

def _mh_dichot(item_resp, matched, ref_mask, foc_mask):
    """2-group MH for dichotomous items WITH continuity correction.
    Matches R difMH(correct=TRUE). Returns (chi2_cc, p_val, or_mh).
    """
    strata  = np.unique(matched[np.isfinite(matched)])
    obs_sum = 0.0
    var_sum = 0.0
    or_num  = 0.0
    or_den  = 0.0
    for s in strata:
        m   = matched == s
        r_m = m & ref_mask
        f_m = m & foc_mask
        if not r_m.any() or not f_m.any():
            continue
        n_1k = int(r_m.sum())
        n_2k = int(f_m.sum())
        n_k  = n_1k + n_2k
        if n_k < 2:
            continue
        a_k  = int((item_resp[r_m] == 1).sum())
        b_k  = n_1k - a_k
        c_k  = int((item_resp[f_m] == 1).sum())
        d_k  = n_2k - c_k
        m_1k = a_k + c_k
        m_0k = b_k + d_k
        if m_1k == 0 or m_0k == 0:
            continue
        e_k     = n_1k * m_1k / n_k
        var_k   = n_1k * n_2k * m_1k * m_0k / (n_k ** 2 * (n_k - 1))
        obs_sum += a_k - e_k
        var_sum += var_k
        or_num  += a_k * d_k / n_k
        or_den  += b_k * c_k / n_k
    if var_sum < 1e-15:
        return None, None, None
    chi2_cc = max(0.0, abs(obs_sum) - 0.5) ** 2 / var_sum
    p_val   = float(_chi2.sf(chi2_cc, df=1))
    or_v    = float(or_num / or_den) if or_den > 1e-15 else None
    return float(chi2_cc), p_val, or_v

def _breslow_day_trend(item_resp, matched, ref_mask, foc_mask, or_mh):
    """Breslow-Day test of trend in odds-ratio heterogeneity for a dichotomous item or a cumulative
    split of a polytomous one, as given by
    Prieto-Maranon et al. (2012) after Breslow & Day (1980) and Penfield (2003). It uses the same
    strata and the same MH common odds ratio as _mh_dichot, with the matching score as the value of
    each stratum. The scores are centered on their mean weighted by the variances, as in the
    correction of Tarone (1985): the residuals of the MH odds ratio do not add up to zero, and
    without centering the result would depend on the origin of the scores and reject too often.
    Detects odds ratios that change with the score (nonuniform DIF), which MH misses.
    Returns (statistic, p_value), or Nones."""
    if or_mh is None or not np.isfinite(or_mh) or or_mh <= 0:
        return None, None
    psi = float(or_mh)
    xs, dev, var = [], [], []
    for s in np.unique(matched[np.isfinite(matched)]):
        m = matched == s
        r_m = m & ref_mask
        f_m = m & foc_mask
        n_r, n_f = int(r_m.sum()), int(f_m.sum())
        T = n_r + n_f
        if n_r == 0 or n_f == 0 or T < 2:
            continue
        a = int((item_resp[r_m] == 1).sum())
        m1 = a + int((item_resp[f_m] == 1).sum())
        if m1 == 0 or m1 == T:
            continue
        # Expected reference-group successes under the common odds ratio: the root of
        # (psi - 1) A^2 - [psi (n_r + m1) + n_f - m1] A + psi n_r m1 = 0 inside the table bounds.
        lo, hi = max(0.0, float(m1 - n_f)), float(min(n_r, m1))
        if abs(psi - 1.0) < 1e-12:
            A = n_r * m1 / T
        else:
            B = psi * (n_r + m1) + (n_f - m1)
            root = np.sqrt(max(B * B - 4.0 * (psi - 1.0) * psi * n_r * m1, 0.0))
            inside = [r for r in ((B - root) / (2.0 * (psi - 1.0)), (B + root) / (2.0 * (psi - 1.0))) if lo < r < hi]
            if not inside:
                continue
            A = inside[0]
        v = 1.0 / (1.0 / A + 1.0 / (n_r - A) + 1.0 / (m1 - A) + 1.0 / (n_f - m1 + A))
        xs.append(float(s))
        dev.append(a - A)
        var.append(v)
    if len(xs) < 2:
        return None, None
    xs, dev, var = np.array(xs), np.array(dev), np.array(var)
    xc  = xs - np.sum(xs * var) / np.sum(var)
    den = float(np.sum(xc ** 2 * var))
    if den < 1e-12:
        return None, None
    stat = max(0.0, abs(float(np.sum(xc * dev))) - 0.5) ** 2 / den
    return float(stat), float(_chi2.sf(stat, df=1))

def _log_or_slope(item_resp, matched, ref_mask, foc_mask, max_iter=50):
    """Effect size of the Breslow-Day trend test: the slope of the log odds ratio on the matching
    score, by maximum likelihood of the stratified logistic model
    logit P(correct) = alpha_s + ref * (beta + gamma * score), one intercept per stratum. gamma is
    the change in the log odds ratio (reference over focal, as the MH odds ratio) per score point.
    Uses the strata of the BDT: both groups present, and neither all correct nor all incorrect.
    Fitted by Newton-Raphson on the counts of each stratum and group. Returns gamma, or None."""
    cells = []
    for s in np.unique(matched[np.isfinite(matched)]):
        m = matched == s
        r_m, f_m = m & ref_mask, m & foc_mask
        n_r, n_f = int(r_m.sum()), int(f_m.sum())
        if n_r == 0 or n_f == 0:
            continue
        y_r, y_f = int((item_resp[r_m] == 1).sum()), int((item_resp[f_m] == 1).sum())
        if y_r + y_f == 0 or y_r + y_f == n_r + n_f:
            continue
        cells.append((float(s), n_r, y_r, n_f, y_f))
    S = len(cells)
    if S < 2:
        return None
    xs = np.array([c[0] for c in cells])
    xc = xs - xs.mean()
    # Design over 2S cells: columns = S intercepts, beta, gamma (score centered for stability;
    # the slope does not change).
    n_c = np.array([c[1] for c in cells] + [c[3] for c in cells], dtype=float)
    y_c = np.array([c[2] for c in cells] + [c[4] for c in cells], dtype=float)
    X = np.zeros((2 * S, S + 2))
    X[np.arange(S), np.arange(S)] = 1.0
    X[S + np.arange(S), np.arange(S)] = 1.0
    X[:S, S] = 1.0
    X[:S, S + 1] = xc
    p0 = np.clip(y_c / n_c, 0.05, 0.95)
    theta = np.zeros(S + 2)
    theta[:S] = 0.5 * (np.log(p0[:S] / (1 - p0[:S])) + np.log(p0[S:] / (1 - p0[S:])))

    def _ll(th):
        eta = X @ th
        return float(np.sum(y_c * eta - n_c * np.logaddexp(0.0, eta)))

    ll = _ll(theta)
    converged = False
    for _ in range(max_iter):
        mu = n_c / (1.0 + np.exp(-(X @ theta)))
        grad = X.T @ (y_c - mu)
        if float(np.max(np.abs(grad))) < 1e-7:
            converged = True
            break
        w = mu * (1.0 - mu / n_c)
        try:
            step = np.linalg.solve(X.T @ (X * w[:, None]), grad)
        except np.linalg.LinAlgError:
            return None
        t = 1.0
        while True:
            cand = theta + t * step
            ll_c = _ll(cand)
            if np.isfinite(ll_c) and ll_c >= ll - 1e-10:
                break
            t *= 0.5
            if t < 1e-6:
                return None
        theta, ll = cand, ll_c
        if float(np.max(np.abs(t * step))) < 1e-9:
            converged = True
            break
    gamma = float(theta[S + 1])
    return gamma if converged and np.isfinite(gamma) else None

def _bdt_splits(item_resp, matched, ref_mask, foc_mask, cuts):
    """Breslow-Day trend test on each cumulative split of the item (response at or above each cut),
    as the Graded Response Model groups the categories. A dichotomous item has the single cut 1.
    Each split uses its own MH common odds ratio. Returns one dict per split that could be tested."""
    out = []
    for c in cuts:
        y = (item_resp >= c).astype(int)
        _, _, or_c = _mh_dichot(y, matched, ref_mask, foc_mask)
        stat, p = _breslow_day_trend(y, matched, ref_mask, foc_mask, or_c)
        if stat is None:
            continue
        out.append({'cut': float(c), 'chi2': stat, 'p_raw': p})
    return out

def _mh_genMH_dichot(item_resp, matched, grp_arr, n_groups):
    """Generalized Mantel-Haenszel for dichotomous items (any number of groups).
    grp_arr: 0 = reference, 1..n_groups-1 = focal groups.
    Matches R genMantelHaenszel. df = n_groups - 1.
    Returns (statistic, p_value).
    """
    nr = n_groups - 1
    if nr < 1:
        return None, None
    strata = np.unique(matched[np.isfinite(matched)])
    a_tot = np.zeros(nr)
    e_tot = np.zeros(nr)
    v_tot = np.zeros((nr, nr))
    for s in strata:
        mask = matched == s
        n_ppk = int(mask.sum())
        if n_ppk < 2:
            continue
        item_m = item_resp[mask]
        grp_m  = grp_arr[mask]
        n_0 = int((item_m == 0).sum())
        n_1 = int((item_m == 1).sum())
        if n_0 == 0 or n_1 == 0:
            continue
        rk = np.array([int((grp_m == g + 1).sum()) for g in range(nr)], dtype=float)
        ak = np.array([int(((grp_m == g + 1) & (item_m == 0)).sum()) for g in range(nr)], dtype=float)
        ek = n_0 * rk / n_ppk
        vk = (n_0 * n_1 / ((n_ppk - 1) * n_ppk ** 2)) * (n_ppk * np.diag(rk) - np.outer(rk, rk))
        a_tot += ak
        e_tot += ek
        v_tot += vk
    diff = a_tot - e_tot
    try:
        gmh = float(np.dot(diff, np.linalg.solve(v_tot, diff)))
    except np.linalg.LinAlgError:
        return None, None
    gmh = max(0.0, gmh)
    return gmh, float(_chi2.sf(gmh, df=nr))

def _mh_polytomus(item_resp, matched, ref_mask, foc_mask):
    """CMH mean score statistic for polytomous items (2 groups).
    Exactly matches R difMantel.poly formula.
    Returns (chi2_stat, p_val, psi_la) where psi_la is the Liu-Agresti common OR.
    """
    strata = np.unique(matched[np.isfinite(matched)])
    S_num = 0.0   # sum of (S_Fm - exp_S_Fm) across strata
    S_den = 0.0   # sum of var_S_Fm across strata
    la_num, la_den = 0.0, 0.0  # Liu-Agresti numerator/denominator
    for s in strata:
        m = matched == s
        f_m = m & foc_mask
        r_m = m & ref_mask
        if not f_m.any() or not r_m.any():
            continue
        temp_F = item_resp[f_m]
        temp_R = item_resp[r_m]
        temp   = item_resp[m]
        temp_F = temp_F[np.isfinite(temp_F)]
        temp_R = temp_R[np.isfinite(temp_R)]
        temp   = temp[np.isfinite(temp)]
        N_Fm = len(temp_F)
        N_Rm = len(temp_R)
        N_m  = N_Fm + N_Rm
        if N_Fm < 1 or N_Rm < 1 or N_m < 2:
            continue
        # CMH mean score (R difMantel.poly formula)
        c_vals_F, cnt_F = np.unique(temp_F, return_counts=True)
        S_Fm     = float(np.dot(c_vals_F, cnt_F))   # observed focal sum
        exp_S_Fm = N_Fm * float(np.mean(temp))      # expected focal sum
        c_vals, cnt = np.unique(temp, return_counts=True)
        if N_m > 1:
            var_p2   = N_m * float(np.dot(c_vals ** 2, cnt)) - float(np.dot(c_vals, cnt)) ** 2
            var_S_Fm = (N_Fm * N_Rm / (N_m ** 2 * (N_m - 1))) * var_p2
        else:
            var_S_Fm = 0.0
        S_num += S_Fm - exp_S_Fm
        if var_S_Fm > 0:
            S_den += var_S_Fm
        # Liu-Agresti common OR (cumulative adjacent-category splits)
        K = len(c_vals)
        for j in range(K - 1):
            cut = c_vals[j]
            nf_above = int((temp_F > cut).sum())
            nr_above = int((temp_R > cut).sum())
            la_num += nf_above * (N_Rm - nr_above) / N_m
            la_den += (N_Fm - nf_above) * nr_above / N_m
    if S_den < 1e-15:
        return None, None, None
    chi2 = S_num ** 2 / S_den
    p_val = float(_chi2.sf(chi2, df=1))
    psi = float(la_num / la_den) if la_den > 1e-15 else None
    return float(chi2), p_val, psi

def analyze(payload_json):
    payload    = json.loads(payload_json)
    item_names = payload['item_names']
    resp_dict  = payload['responses']
    groups     = np.array(payload['groups'], dtype=int)
    is_dichot  = bool(payload.get('is_dichot', False))
    max_iter   = int(payload.get('max_iter', 50))
    or_thr     = float(payload.get('or_threshold', 1.25))
    p_thr      = float(payload.get('p_threshold', 0.05))
    n_groups   = int(payload.get('n_groups', 2))
    dimension  = payload.get('dimension', None)
    # Decision rule with two groups: MH alone, or MH or the Breslow-Day trend test (BDT), each at
    # half of the threshold (default, the Bonferroni correction for two tests) or each at the
    # threshold. Polytomous items are tested on their cumulative splits.
    mh_rule    = payload.get('mh_rule', 'mh_bdt_split')
    use_bdt    = n_groups == 2 and mh_rule in ('mh_bdt', 'mh_bdt_split')
    alpha      = p_thr / 2.0 if use_bdt and mh_rule == 'mh_bdt_split' else p_thr

    n_items = len(item_names)
    n       = len(groups)
    resp_arr = np.full((n, n_items), np.nan)
    for j, name in enumerate(item_names):
        vals = resp_dict.get(name, [])
        for i in range(min(n, len(vals))):
            v = vals[i]
            if v is not None and not (isinstance(v, float) and np.isnan(v)):
                resp_arr[i, j] = float(v)

    valid    = ~np.isnan(resp_arr).any(axis=1) & (groups >= 0)
    resp_arr = resp_arr[valid]
    grp_arr  = groups[valid]
    ref_mask = grp_arr == 0
    foc_mask = grp_arr == 1
    # Cumulative splits of each item: response at or above each category but the lowest.
    cuts = [np.unique(resp_arr[:, j])[1:] for j in range(n_items)]

    # Below THIN_MIN respondents in the smaller group, thick matching: strata of about equal frequency.
    n_min    = min(int((grp_arr == g).sum()) for g in range(n_groups))
    n_strata = max(2, min(10, n_min // 10)) if n_min < THIN_MIN else None

    def _test(anchor_set):
        """Tests each anchor item, matching on the score of all of them. The items already removed
        are not tested again, so every tested item is part of its own matching score.
        Returns the result of each item, by its index, and the matching score."""
        tested  = sorted(anchor_set)
        matched = _match(np.sum(resp_arr[:, tested], axis=1), n_strata)
        rows = {}
        for j in tested:
            if is_dichot and n_groups == 2:
                # Standard 2-group MH with continuity correction (R difMH correct=TRUE)
                chi2, p_raw, or_v = _mh_dichot(resp_arr[:, j].astype(int), matched, ref_mask, foc_mask)
                df  = 1
                psi = None
            elif is_dichot:
                # Multi-group: generalized MH, no continuity correction
                chi2, p_raw = _mh_genMH_dichot(resp_arr[:, j].astype(int), matched, grp_arr, n_groups)
                df   = n_groups - 1
                or_v = None
                psi  = None
            else:
                # Polytomous 2-group: CMH mean score (R difMantel.poly)
                chi2, p_raw, psi = _mh_polytomus(resp_arr[:, j].astype(float), matched, ref_mask, foc_mask)
                df   = 1
                or_v = psi
            rows[j] = {
                'item': item_names[j],
                'chi2': chi2, 'p_raw': p_raw, 'df': df, 'or': or_v, 'psi': psi,
            }

        # Holm correction across the tested items, for dichotomous and polytomous items alike
        p_adj_arr = _holm_correction(np.array([1.0 if r['p_raw'] is None else r['p_raw'] for r in rows.values()]))
        for r, p_adj in zip(rows.values(), p_adj_arr):
            r['p_adj'] = float(p_adj) if r['p_raw'] is not None else None
            r['variant'] = r['p_adj'] is not None and r['p_adj'] < alpha
            if r['or'] is not None and or_thr > 1:
                r['variant'] = r['variant'] and (r['or'] > or_thr or r['or'] < 1.0 / or_thr)
            # Smallest p among the tests that flag the item, and its statistic to break ties
            r['_evidence'] = (r['p_raw'], -r['chi2']) if r['variant'] else (1.0, 0.0)

        if use_bdt:
            # One Holm family with every split of every tested item. An item takes its split with the
            # smallest corrected p.
            for j, r in rows.items():
                r['_splits'] = _bdt_splits(resp_arr[:, j], matched, ref_mask, foc_mask, cuts[j])
            flat = [sp for r in rows.values() for sp in r['_splits']]
            for sp, p_adj in zip(flat, _holm_correction(np.array([sp['p_raw'] for sp in flat]))):
                sp['p_adj'] = float(p_adj)
            for r in rows.values():
                sps  = r.pop('_splits')
                best = min(sps, key=lambda sp: (sp['p_adj'], sp['p_raw'], -sp['chi2'])) if sps else None
                r['bdt_chi2']  = best['chi2'] if best else None
                r['bdt_p_raw'] = best['p_raw'] if best else None
                r['bdt_p_adj'] = best['p_adj'] if best else None
                r['bdt_cut']   = best['cut'] if best and not is_dichot else None
                r['bdt_slope'] = None
                r['_cut']      = best['cut'] if best else None
                # No OR threshold: the common OR of an item with nonuniform DIF can be close to 1.
                r['mh_variant']  = r['variant']
                r['bdt_variant'] = best is not None and best['p_adj'] < alpha
                r['variant']     = r['mh_variant'] or r['bdt_variant']
                if r['bdt_variant']:
                    # The p of the item is that of its best split, corrected for the number of splits
                    r['_evidence'] = min(r['_evidence'], (min(1.0, len(sps) * best['p_raw']), -best['chi2']))
        return rows, matched

    def _final(j, row, matched):
        """The result of an item as it is returned: with the effect size of BDT, without the working fields."""
        cut = row.pop('_cut', None)
        row.pop('_evidence')
        if cut is not None:
            row['bdt_slope'] = _log_or_slope((resp_arr[:, j] >= cut).astype(int), matched, ref_mask, foc_mask)
        return row

    # Purification one item at a time (de Ayala, 2022): the flagged item with the smallest p has DIF, leaves
    # the anchor with the result of that pass, and is not tested again. It ends when no item is
    # flagged, or when only one is left, which cannot be tested against itself.
    anchor_set = set(range(n_items))
    removed    = {}
    converged  = False
    iterations = 0
    while len(anchor_set) > 1 and iterations < max_iter:
        iterations += 1
        rows, matched = _test(anchor_set)
        flagged = [j for j in rows if rows[j]['variant']]
        if not flagged:
            converged = True
            break
        worst = min(flagged, key=lambda j: rows[j]['_evidence'])
        removed[worst] = _final(worst, rows[worst], matched)
        anchor_set.discard(worst)
    one_left = len(anchor_set) == 1 and n_items > 1

    # Results of the items that are left. If the iterations ran out, some can still be flagged.
    rows, matched = _test(anchor_set)
    results = [removed[j] if j in removed else _final(j, rows[j], matched) for j in range(n_items)]

    return json.dumps({
        'results': results, 'iterations': iterations,
        'converged': converged or len(anchor_set) == 1, 'one_left': one_left,
        'matching': 'thick' if n_strata else 'thin', 'n_strata': n_strata, 'n_min': n_min,
        'dimension': dimension, 'is_dichot': is_dichot,
        'rule': mh_rule if use_bdt else 'mh', 'alpha': alpha,
        'anchor_items': [r['item'] for r in results if not r['variant']],
    })
`;

  // The dimensions run one after another, as each one takes a moment. onProgress(dim, finished) says which one starts and
  // how many are done; the first one starts when the engine is ready.
  function runAll(payload, dims, onProgress) {
    return Object.keys(dims).reduce(function (previous, dim, index) {
      return previous.then(function (results) {
        onProgress(dim, index);
        return window.DIFWorkers.run('mh', window.DIFData.dimensionPayload(payload, dims, dim)).then(function (result) {
          return results.concat(result);
        });
      });
    }, window.DIFWorkers.load(1).then(function () { return []; }));
  }

  window.DIFMHRunner = { PYTHON: PYTHON, runAll: runAll };
})();
