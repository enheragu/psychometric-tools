/**
 * app.js — The sample of countries: the ways to change it, its analysis, and its export.
 */
(() => {
  const $ = id => document.getElementById(id);
  const t = I18n.t;

  const selected = new Set();                      // ISO-3 codes of the sample. The map and the list read it
  const status = window.SharedSimStatus.create('sim-progress', t);
  let analysis = null;                             // { model, income } of the sample, once it has been analyzed
  let rejected = { unknown: [], withoutHdi: [] };  // names that could not be added

  // ── Sample ────────────────────────────────────────────────────────

  /** Change the sample and show it. The results on the page were those of the previous one. */
  function changeSample(change) {
    change();
    MapView.refresh();
    CountryList.refresh();
    showCount();
    analysis = null;
    Results.hide();
    status.clear();
    allowExport(false);
  }

  function toggle(iso3) {
    changeSample(() => { if (!selected.delete(iso3)) selected.add(iso3); });
  }

  function showCount() {
    $('sample-size').textContent = selected.size;
    $('sample-size-text').textContent = t(selected.size === 1 ? 'country_selected' : 'countries_selected');
  }

  /** Add the names written in the box. The ones that are not recognized stay in it, to be corrected. */
  function addWritten() {
    const box = $('country-input');
    const names = box.value.split(/[;\t\n\r]+/)
      .flatMap(line => (Data.resolve(line) ? [line] : line.split(',')))   // "Gambia, The" is one name
      .map(name => name.trim())
      .filter(Boolean);
    const has = name => Boolean(Data.COUNTRY_BY_ISO3[Data.resolve(name)]);
    rejected = {
      unknown: names.filter(name => !Data.resolve(name)),
      withoutHdi: names.filter(name => Data.resolve(name) && !has(name)),
    };
    changeSample(() => names.filter(has).forEach(name => selected.add(Data.resolve(name))));
    box.value = rejected.unknown.join(', ');
    showRejected();
  }

  function showRejected() {
    const { unknown, withoutHdi } = rejected;
    const lang = I18n.getLang();
    const withSuggestion = name => {
      const suggestion = Data.suggest(name, lang);
      return suggestion ? t('input_suggestion', { name, suggestion }) : name;
    };
    $('input-notice').textContent = [
      unknown.length && t('input_unknown', { names: unknown.map(withSuggestion).join(', ') }),
      withoutHdi.length && t('input_without_hdi', { names: withoutHdi.map(name => Data.getCountryLabel(Data.resolve(name), lang)).join(', ') }),
    ].filter(Boolean).join(' ');
    $('input-notice').classList.toggle('hidden', !unknown.length && !withoutHdi.length);
  }

  // ── Analysis ──────────────────────────────────────────────────────

  function run() {
    if (!selected.size) {
      status.show('run_need_selection', null, { type: 'error' });
      return;
    }
    const iterations = Number($('n-sim-iter').value);
    status.show('sim_status_running', { iterations }, { busy: true });

    // The analysis blocks the page, so the line above has to be painted first.
    window.SharedUiCore.afterPaint(() => {
      const start = performance.now();
      const model = Regression.analyse(selected);
      if (model.error) {   // nothing to compare: none, one, all, or all but one of the countries
        status.show(`run_error_${model.error}`, null, { type: 'error' });
        return;
      }
      analysis = { model, income: Income.analyse(selected, { iterations }) };
      Results.show(analysis.model, analysis.income);
      allowExport(true);
      status.show('sim_status_done', { time: window.SharedSimStatus.duration(performance.now() - start) }, { type: 'ok' });
    });
  }

  // ── Export ────────────────────────────────────────────────────────

  function allowExport(isAllowed) {
    $('btn-export').disabled = !isAllowed;
    $('btn-export-json').disabled = !isAllowed;
  }

  const today = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');

  const probability = (model, { hdi }) => Regression.sigmoid(model.beta0 + model.beta1 * hdi);

  function exportCsv() {
    const { model, income } = analysis;
    const rows = [
      ['section', 'metric', 'value'],
      ['summary', 'selected_countries', selected.size],
      ['summary', 'total_countries', Data.COUNTRY_DATA.length],
      ['summary', 'total_countries_with_income_group', Data.COUNTRY_DATA.filter(row => row.incomeGroup).length],
      ['model', 'mean_hdi_selected', model.meanHdiSel.toFixed(6)],
      ['model', 'mean_hdi_not_selected', model.meanHdiNsel.toFixed(6)],
      ['model', 'estimation_method', model.method],
      ['model', 'separation', model.separation],
      ['model', 'iterations', model.iterations],
      ['model', 'converged', model.converged],
      ['model', 'beta0', model.beta0.toFixed(6)],
      ['model', 'beta1', model.beta1.toFixed(6)],
      ['model', 'odds_ratio_exp_beta1', Math.exp(model.beta1 / 100).toFixed(6)],
      ['model', 'std_error_beta1', model.se.toFixed(6)],
      ['model', 'z', model.z.toFixed(6)],
      ...(model.chi2 === null ? [] : [['model', 'penalized_lr_chi2', model.chi2.toFixed(6)]]),
      ['model', 'p_value_test', model.test],
      ['model', 'p_value', model.pValue.toExponential(6)],
      ['model', 'auc', model.auc.toFixed(6)],
    ];
    if (income.error) {
      rows.push(['income_subsampling', 'status', income.error]);
    } else {
      rows.push(
        ['income_subsampling', 'sample_size', income.sampleSize],
        ['income_subsampling', 'universe_size', income.universeSize],
        ['income_subsampling', 'iterations', income.iterations],
        ['income_subsampling', 'excluded_iso3', income.excludedIso3.join('|')],
      );
      for (const group of income.groups) {
        const section = `income_subsampling_${group.key}`;
        rows.push(
          [section, 'observed_pct', group.observedPct.toFixed(3)],
          [section, 'observed_count', group.observedCount],
          [section, 'universe_pct', group.universePct.toFixed(3)],
          [section, 'p025', group.p025.toFixed(3)],
          [section, 'p50', group.p50.toFixed(3)],
          [section, 'p975', group.p975.toFixed(3)],
          [section, 'outside_95', Number(group.outsideCi)],
        );
      }
    }

    const countries = Data.COUNTRY_DATA.map(row => [
      row.country,
      row.iso3,
      Number(selected.has(row.iso3)),
      row.hdi.toFixed(3),
      row.hdiYear,
      row.incomeGroup,
      row.incomeYear,
      probability(model, row).toFixed(6),
    ]);

    window.SharedUiCore.downloadCsv(rows, `c-nrsbtool-results-${today()}.csv`);
    window.SharedUiCore.downloadCsv(
      [['country', 'iso3', 'selected', 'hdi', 'hdi_year', 'income_group', 'income_year', 'prob_selected_by_hdi'], ...countries],
      `c-nrsbtool-countries-${today()}.csv`,
    );
  }

  function exportJson() {
    // Without what is only for the charts
    const { sigmoidCurve, rocCurve, samples, ...model } = analysis.model;
    const { groups, ...income } = analysis.income;
    window.SharedUiCore.downloadJson({
      exported_at_utc: new Date().toISOString(),
      summary: {
        selected_countries: selected.size,
        total_countries: Data.COUNTRY_DATA.length,
        total_countries_with_income_group: Data.COUNTRY_DATA.filter(row => row.incomeGroup).length,
      },
      model,
      income_subsampling: { ...income, groups: groups?.map(({ distribution, ...group }) => group) },
      countries: Data.COUNTRY_DATA.map(row => ({
        country: row.country,
        iso3: row.iso3,
        selected: selected.has(row.iso3),
        hdi: row.hdi,
        hdi_year: row.hdiYear,
        income_group: row.incomeGroup,
        income_group_label: row.incomeGroupLabel,
        income_year: row.incomeYear,
        prob_selected_by_hdi: probability(model, row),
      })),
    }, `c-nrsbtool-export-${today()}.json`);
  }

  // ── Map legend ────────────────────────────────────────────────────

  const inIncomeGroup = group => ({ iso3 }) => Data.COUNTRY_BY_ISO3[iso3]?.incomeGroup === group;
  const nearHdi = hdi => ({ iso3 }) => Math.abs(Data.COUNTRY_BY_ISO3[iso3]?.hdi - hdi) <= 0.08;

  /** The parts of the legend light up their countries. */
  function bindLegend() {
    const scale = $('hdi-scale');
    scale.style.background = Colors.hdiGradient;
    scale.addEventListener('mousemove', event => {
      const { left, width } = scale.getBoundingClientRect();
      MapView.highlight(nearHdi((event.clientX - left) / width));
    });
    scale.addEventListener('mouseleave', () => MapView.highlight(null));

    const groups = Data.INCOME_GROUP_ORDER.map(group => {
      const item = $('income-legend-item').content.firstElementChild.cloneNode(true);
      item.dataset.group = group;
      item.querySelector('.income-swatch').style.background = Colors.income(group);
      item.addEventListener('mouseenter', () => MapView.highlight(inIncomeGroup(group)));
      item.addEventListener('mouseleave', () => MapView.highlight(null));
      return item;
    });
    $('legend-income').append(...groups);

    window.SharedUiCore.bindSegmented('map-colors', mode => {
      MapView.setColorMode(mode);
      $('legend-hdi').classList.toggle('hidden', mode !== 'hdi');
      $('legend-income').classList.toggle('hidden', mode !== 'income');
    });
  }

  function writeLegend() {
    document.querySelectorAll('#legend-income [data-group]').forEach(item => {
      item.querySelector('strong').textContent = t(`income_abbr_${item.dataset.group}`);
      item.querySelector('.income-name').textContent = t(`income_group_${item.dataset.group}`);
    });
  }

  // ── Page ──────────────────────────────────────────────────────────

  function writeDataNote() {
    const { generatedAt, hdiYear, incomeYear } = Data.getMeta();
    const date = generatedAt
      ? new Date(generatedAt).toLocaleDateString(I18n.getLang() === 'es' ? 'es-ES' : 'en-GB', { dateStyle: 'long' })
      : t('footer_unknown');
    $('data-updated').textContent = t('footer_data_updated', { date });
    $('data-years').textContent = t('footer_latest_year', { year: hdiYear, incomeYear });
  }

  /** The texts that depend on the data or on the sample. */
  function writeTexts() {
    showCount();
    showRejected();
    writeLegend();
    writeDataNote();
    CountryList.refreshTexts();
    Results.refresh();
  }

  async function drawMap() {
    const note = $('map-note');
    try {
      await MapView.init('map', selected, toggle);
      note.remove();
    } catch (error) {
      console.warn('Map unavailable:', error);
      note.dataset.i18n = 'map_unavailable';
      note.textContent = t('map_unavailable');
    }
  }

  async function init() {
    let isReady = false;
    window.SharedToolPageShell.initToolPage({
      toolId: 'C-NRSBTool',
      i18nApi: I18n,
      onApplyLanguage: () => { if (isReady) writeTexts(); },
      onApplyTheme: Results.refresh,
    });

    try {
      await Data.init();
    } catch (error) {
      status.show('data_load_error', { message: error.message }, { type: 'error' });
      return;
    }

    Results.init();
    CountryList.init(selected, toggle);
    bindLegend();
    isReady = true;
    writeTexts();

    $('btn-add').addEventListener('click', addWritten);
    $('country-input').addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey) return;
      event.preventDefault();
      addWritten();
    });
    const all = Data.COUNTRY_DATA.map(({ iso3 }) => iso3);
    $('btn-select-all').addEventListener('click', () => changeSample(() => all.forEach(iso3 => selected.add(iso3))));
    $('btn-invert').addEventListener('click', () => changeSample(() => all.forEach(iso3 => { if (!selected.delete(iso3)) selected.add(iso3); })));
    $('btn-clear').addEventListener('click', () => {
      changeSample(() => selected.clear());
      $('country-input').value = '';
      addWritten();
    });
    $('btn-run').addEventListener('click', run);
    $('btn-run').disabled = false;
    $('btn-export').addEventListener('click', exportCsv);
    $('btn-export-json').addEventListener('click', exportJson);

    await drawMap();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
