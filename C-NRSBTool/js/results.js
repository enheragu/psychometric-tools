/**
 * results.js — Results on the page: tables, conclusions, and charts.
 */
const Results = (() => {
  const $ = id => document.getElementById(id);
  const t = I18n.t;

  let _shown = null;       // { model, income }, or null with no results on the page
  let _window = null;      // where a chart can be seen bigger

  const CHARTS = {
    regression: { canvas: 'regression-chart', button: 'btn-expand-regression', title: 'chart_title', draw: canvas => Charts.regression(canvas, _shown.model) },
    roc:        { canvas: 'roc-chart', button: 'btn-expand-roc', title: 'roc_title', draw: canvas => Charts.roc(canvas, _shown.model) },
    income:     { canvas: 'income-chart', button: 'btn-expand-income', title: 'income_chart_title', draw: canvas => Charts.income(canvas, _shown.income) },
  };

  function init() {
    window.SharedTabs.bind($('results-tabs'));
    _window = window.SharedChartInteractions.createWindow('chart-modal-overlay');
    for (const chart of Object.values(CHARTS)) {
      const expand = () => _window.open({ title: () => t(chart.title), draw: chart.draw });
      $(chart.button).addEventListener('click', expand);
      window.SharedChartInteractions.attach({ canvas: $(chart.canvas), getChart: () => chart.onPage, readonly: true, onActivate: expand });
    }
  }

  function show(model, income) {
    _shown = { model, income };
    $('results').classList.remove('hidden');
    refresh();
    $('results').scrollIntoView({ behavior: 'smooth' });
  }

  function hide() {
    _shown = null;
    $('results').classList.add('hidden');
  }

  /** Write everything again, in the language and the colors of the page. */
  function refresh() {
    if (!_shown) return;
    _writeModel(_shown.model);
    _writeIncome(_shown.income);
    for (const [name, chart] of Object.entries(CHARTS)) {
      chart.onPage?.destroy();
      chart.onPage = _shown[name === 'income' ? 'income' : 'model'].error ? null : chart.draw($(chart.canvas));
    }
    _window.redraw();
  }

  /** Row of a table: the name of what it has, and figures. */
  function _row(name, ...figures) {
    const row = document.createElement('tr');
    [name, ...figures].forEach((content, i) => {
      const cell = document.createElement('td');
      if (i === 0) cell.className = 'shared-cell-text';
      cell.append(...[content].flat());
      row.append(cell);
    });
    return row;
  }

  function _span(className, text = '') {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    return span;
  }

  // ── HDI ───────────────────────────────────────────────────────────

  function _writeModel(m) {
    const figure = value => value.toFixed(3);
    const oddsRatio = Math.exp(m.beta1 / 100);
    const pValue = m.pValue < 0.001 ? '< 0.001' : figure(m.pValue);

    $('stats-body').replaceChildren(
      _row(t('stat_n_selected'), m.n1),
      _row(t('stat_n_total'), m.total),
      _row(t('stat_hdi_sel'), figure(m.meanHdiSel)),
      _row(t('stat_hdi_nsel'), figure(m.meanHdiNsel)),
      _row(t('stat_beta0'), figure(m.beta0)),
      _row(t('stat_beta1'), figure(m.beta1)),
      _row(t('stat_or'), oddsRatio >= 1000 || oddsRatio <= 0.001 ? oddsRatio.toExponential(2) : figure(oddsRatio)),
      _row(t('stat_se'), figure(m.se)),
      m.test === 'penalized-lr' ? _row(t('stat_chi2_plr'), figure(m.chi2)) : _row(t('stat_z'), figure(m.z)),
      _row(t('stat_pval'), pValue),
      _row(t('stat_auc'), figure(m.auc)),
      _row(t('stat_method'), t(m.method === 'firth' ? 'method_firth' : 'method_ml_irls')),
    );

    $('model-significance').textContent = t(m.significant ? 'sig_yes' : 'sig_no');
    $('model-significance').classList.toggle('is-significant', m.significant);
    $('model-conclusion').textContent = t(!m.significant ? 'interp_ns' : m.beta1 > 0 ? 'interp_pos' : 'interp_neg', {
      b1: figure(m.beta1),
      p: m.pValue < 0.001 ? pValue : `= ${pValue}`,
      auc: figure(m.auc),
    });

    // Why Firth's method was used, if it was
    $('method-note').classList.toggle('hidden', m.method !== 'firth');
    if (m.method === 'firth') $('method-note').textContent = t(`note_firth_${m.separation.replace('-', '_')}`);

    $('scatter-note').textContent = t('chart_note_scatter') + (Math.abs(m.beta1) < 2 ? ` ${t('chart_note_near_linear')}` : '');
  }

  // ── Income groups ─────────────────────────────────────────────────

  function _writeIncome(r) {
    // No country of the sample has an income group: there is nothing to compare.
    $('income-results').classList.toggle('hidden', Boolean(r.error));
    $('income-error').classList.toggle('hidden', !r.error);
    if (r.error) {
      $('income-error').textContent = t(`income_error_${r.error}`);
      return;
    }

    const percent = value => `${value.toFixed(1)}%`;

    $('income-summary').textContent = t('income_summary_line', { n: r.sampleSize, universe: r.universeSize, iterations: r.iterations });

    $('income-body').replaceChildren(...r.groups.map((group, i) => {
      const swatch = _span('income-swatch');
      swatch.style.background = Colors.income(group.key);
      const row = _row(
        [swatch, t(`income_group_${group.key}`), ...(group.outsideCi ? ['\u00a0', _span('income-flag', '●')] : [])],
        [percent(group.observedPct), ' ', _span('income-count', `(${group.observedCount})`)],
        `${percent(group.p025)} – ${percent(group.p975)}`,
      );
      row.addEventListener('mouseenter', () => Charts.highlightIncomeGroup(CHARTS.income.onPage, i));
      row.addEventListener('mouseleave', () => Charts.highlightIncomeGroup(CHARTS.income.onPage, null));
      return row;
    }));

    const outside = r.groups.filter(group => group.outsideCi);
    $('income-flag-note').classList.toggle('hidden', !outside.length);
    const conclusions = outside.map(group => t(group.observedPct > group.p975 ? 'income_interp_over' : 'income_interp_under', {
      group: t(`income_group_${group.key}`),
      obs: group.observedPct.toFixed(1),
      lo: group.p025.toFixed(1),
      hi: group.p975.toFixed(1),
    }));
    if (!outside.length) conclusions.push(t('income_interp_balanced'));
    $('income-conclusion').replaceChildren(...conclusions.map(text => {
      const line = document.createElement('p');
      line.textContent = text;
      return line;
    }));

    $('income-excluded').classList.toggle('hidden', !r.excludedIso3.length);
    $('income-excluded').textContent = t('income_excluded_note', {
      count: r.excludedIso3.length,
      names: r.excludedIso3.map(iso3 => Data.getCountryLabel(iso3, I18n.getLang())).join(', '),
    });
  }

  return { init, show, hide, refresh };
})();
