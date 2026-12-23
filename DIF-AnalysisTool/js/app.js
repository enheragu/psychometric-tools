(function () {
  if (window.DIFAnalysisApp) return;

  var I18n = window.DIFAnalysisI18n;
  var t = I18n.t;
  var ALL_OTHERS = '__all__';     // focal group that stands for every group but the reference
  var TSW_MIN_GROUP = 800;        // respondents of each group that TSW needs
  var MH_SMALL_GROUP = 200;       // with fewer in a group, MH misses many items with DIF
  var TSW_SLOW_SAMPLE = 5000;     // respondents from which TSW takes minutes

  var source = null;      // last file read: { name, text }
  var data = null;        // what DIFData.parse made of it, or null
  var analysis = null;    // the analysis in progress. Cancelling takes it away, and what was left of it stops there
  var results = null;     // the last results: { config, levels, shown: index of the level on the page }

  var fileStatus = window.SharedSimStatus.create('dif-status', t);
  var status = window.SharedSimStatus.create('sim-progress', t);

  function $(id) { return document.getElementById(id); }

  function make(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // ── Data file ─────────────────────────────────────────────────────────────

  function readData(name, text) {
    var delimiter = $('dif-delimiter').value;
    var parsed = window.DIFData.parse(text, delimiter === 'auto' ? null : delimiter);
    cancelAnalysis();
    setResults(null);
    status.clear();
    source = { name: name, text: text };
    data = parsed.error ? null : parsed;
    if (data) {
      fileStatus.show('file_loaded', {
        name: name,
        rows: data.nRows,
        items: data.itemNames.length,
        dims: Object.keys(data.dimensions).length,
      }, { type: 'ok' });
    } else {
      fileStatus.show('file_error_' + parsed.error, null, { type: 'error' });
    }
    fillVariables();
    showDetectedType();
    warnSampleSize();
  }

  function loadExample(name) {
    fileStatus.show('load_example_loading', null, { busy: 'background' });
    fetch('sample_data/' + name).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.text();
    }).then(function (text) {
      $('dif-delimiter').value = 'auto';
      readData(name, text);
    }).catch(function (error) {
      console.error('[DIFAnalysis]', error);
      fileStatus.show('load_example_error', null, { type: 'error' });
    });
  }

  function showDetectedType() {
    var select = $('dif-item-type');
    var detected = data && select.value === 'auto' ? select.querySelector('[value="' + data.detectedType + '"]') : null;
    $('dif-type-detected').textContent = detected ? t('item_type_detected', { type: detected.textContent }) : '';
  }

  // ── Groups ────────────────────────────────────────────────────────────────

  function fillSelect(select, values, kept) {
    select.length = kept || 0;
    values.forEach(function (value) { select.add(new Option(value, value)); });
  }

  function groupsOf(variable) {
    return data && variable ? window.DIFData.groupValues(data.metaCols, variable) : [];
  }

  function sizesOf(sample, variable) {
    var sizes = {};
    (sample.metaCols[variable] || []).forEach(function (group) { sizes[group] = (sizes[group] || 0) + 1; });
    return sizes;
  }

  function fillVariables() {
    var names = data ? data.metaColNames : [];
    ['dif-group-var', 'dif-group-ref', 'dif-group-foc', 'dif-nested-var', 'dif-run-btn'].forEach(function (id) {
      $(id).disabled = !data;
    });
    fillSelect($('dif-group-var'), names);
    fillSelect($('dif-nested-var'), names, 1);
    fillGroups();
    fillNestedLevels();
  }

  // Proposes the two largest groups, with the largest one as the reference.
  function fillGroups() {
    var variable = $('dif-group-var').value;
    var groups = groupsOf(variable);
    fillSelect($('dif-group-ref'), groups);
    fillSelect($('dif-group-foc'), groups);
    if (!groups.length) return;

    var sizes = sizesOf(data, variable);
    var bySize = groups.slice().sort(function (a, b) { return sizes[b] - sizes[a]; });
    $('dif-group-ref').value = bySize[0];
    $('dif-group-foc').value = bySize[1] || bySize[0];
    if (groups.length > 2) {
      var allOthers = new Option(t('group_foc_all'), ALL_OTHERS);
      allOthers.setAttribute('data-i18n', 'group_foc_all');
      $('dif-group-foc').add(allOthers);
    }
  }

  function fillNestedLevels() {
    var levels = groupsOf($('dif-nested-var').value);
    fillSelect($('dif-nested-filter'), levels, 1);
    $('dif-nested-filter').disabled = !levels.length;
  }

  // ── Method ────────────────────────────────────────────────────────────────

  function chosenMethod() {
    return document.querySelector('input[name="dif-method"]:checked').value;
  }

  function describeMethod() {
    $('dif-method-desc').innerHTML = t('method_desc_' + chosenMethod());
  }

  function warnSampleSize() {
    var isSlow = !!data && chosenMethod() !== 'mh' && data.nRows > TSW_SLOW_SAMPLE;
    $('dif-size-warn').classList.toggle('hidden', !isSlow);
    if (isSlow) $('dif-size-warn').textContent = t('warn_large_dataset', { n: data.nRows.toLocaleString(I18n.getLang()) });
  }

  // ── Analysis ──────────────────────────────────────────────────────────────

  function readConfig() {
    var type = $('dif-item-type').value;
    return {
      groupVar: $('dif-group-var').value,
      groupRef: $('dif-group-ref').value,
      groupFoc: $('dif-group-foc').value,
      nestedVar: $('dif-nested-var').value || null,
      nestedLevel: $('dif-nested-filter').value || null,
      itemType: type === 'auto' ? data.detectedType : type,
      method: chosenMethod(),
      orThreshold: Number($('dif-or-thr').value),
      pThreshold: Number($('dif-p-thr').value),
      mhRule: $('dif-mh-rule').value,
      maxIter: Number($('dif-max-iter').value),
    };
  }

  // The parts of the analysis: one per focal group and per level of the nested variable. Each one has the name that tells
  // it from the others, if there are others or if it is only part of the sample.
  function levelsOf(config) {
    var focalGroups = [config.groupFoc];
    if (config.groupFoc === ALL_OTHERS) {
      focalGroups = groupsOf(config.groupVar).filter(function (group) { return group !== config.groupRef; });
    }
    var nestedLevels = [config.nestedLevel];
    if (config.nestedVar && !config.nestedLevel) nestedLevels = groupsOf(config.nestedVar);

    var levels = [];
    focalGroups.forEach(function (focal) {
      nestedLevels.forEach(function (nested) {
        var names = (focalGroups.length > 1 ? [focal] : []).concat(nested || []);
        levels.push({ level: names.join(' · ') || null, groupRef: config.groupRef, groupFoc: focal, nestedLevel: nested });
      });
    });
    return levels;
  }

  // Runs one of those parts. report(fraction, key, vars) says how far it has got.
  async function analyzeLevel(level, config, report) {
    var sample = level.nestedLevel === null
      ? data
      : window.DIFData.filterByNested(data, config.nestedVar, level.nestedLevel);
    var sizes = sizesOf(sample, config.groupVar);
    var smallest = Math.min(sizes[level.groupRef] || 0, sizes[level.groupFoc] || 0);
    var dims = sample.dimensions;
    var result = Object.assign({
      dims: dims, doMH: false, doTSW: false, mhResults: null, tswResults: null, warning: null,
    }, level);
    if (smallest === 0) {
      result.warning = 'warn_no_group';
      return result;
    }
    if (config.method !== 'mh' && smallest < TSW_MIN_GROUP) result.warning = 'warn_tsw_small';
    result.doTSW = config.method !== 'mh' && !result.warning;
    result.doMH = config.method !== 'tsw' || !result.doTSW;

    var payload = window.DIFData.buildPayload(sample, Object.assign({}, config, { groupFoc: level.groupFoc }));
    var count = Object.keys(dims).length;
    var mhShare = !result.doMH ? 0 : result.doTSW ? .15 : 1;    // of the progress bar: TSW takes most of the time
    var anchors = {};
    Object.keys(dims).forEach(function (dim) { anchors[dim] = dims[dim]; });

    if (result.doMH) {
      report(0, 'loading_pyodide');
      result.mhResults = await window.DIFMHRunner.runAll(payload, dims, function (dim, finished) {
        report(mhShare * finished / count, 'running_mh', { dim: dim });
      });
      result.mhResults.forEach(function (dimResult) { anchors[dimResult.dimension] = dimResult.anchor_items; });
    }
    if (result.doTSW) {
      report(mhShare, 'loading_pyodide');
      result.tswResults = await window.DIFTSWRunner.runAll(payload, dims, anchors, function (fraction, fits, unfinished) {
        report(mhShare + (1 - mhShare) * fraction, 'running_tsw', { dims: unfinished.join(', '), n: fits });
      });
    }
    return result;
  }

  async function runAnalysis() {
    if (analysis || !data) return;
    var config = readConfig();
    if (groupsOf(config.groupVar).length < 2) {
      status.show('one_group', null, { type: 'error' });
      return;
    }
    if (config.groupRef === config.groupFoc) {
      status.show('same_group', null, { type: 'error' });
      return;
    }

    var thisAnalysis = { start: Date.now() };
    var levels = levelsOf(config);
    var done = [];
    setResults(null);
    setAnalysis(thisAnalysis);
    status.show('loading_pyodide', null, { busy: 'background', progress: 0 });
    try {
      for (var i = 0; i < levels.length; i += 1) {
        done.push(await analyzeLevel(levels[i], config, function (fraction, key, vars) {
          if (analysis !== thisAnalysis) return;
          status.show(key, Object.assign({ level: levels[i].level ? '[' + levels[i].level + '] ' : '' }, vars), {
            busy: 'background',
            progress: (i + fraction) / levels.length,
          });
        }));
        if (analysis !== thisAnalysis) return;
      }
      setAnalysis(null);
      setResults({ config: config, levels: done, shown: 0 });
      status.show('done', { time: window.SharedSimStatus.duration(Date.now() - thisAnalysis.start) }, { type: 'ok' });
    } catch (error) {
      if (analysis !== thisAnalysis) return;
      console.error('[DIFAnalysis]', error);
      setAnalysis(null);
      status.show(error.isLoadError ? 'engine_error' : 'status_error', null, { type: 'error' });
    }
  }

  function setAnalysis(next) {
    analysis = next;
    $('dif-run-btn').disabled = !!next || !data;
    $('dif-cancel-btn').classList.toggle('hidden', !next);
  }

  function cancelAnalysis() {
    if (!analysis) return;
    setAnalysis(null);
    window.DIFWorkers.terminateAll();
    status.show('cancel_status');
  }

  // ── Results on the page ───────────────────────────────────────────────────

  function setResults(next) {
    results = next;
    $('dif-export-csv-btn').disabled = !results;
    $('dif-export-json-btn').disabled = !results;
    if (results) fillSelect($('dif-level'), results.levels.map(function (level) { return level.level; }));
    drawResults();
  }

  // Everything is written again when another level is chosen or the language changes.
  function drawResults() {
    var box = $('dif-level-results');
    $('dif-results').classList.toggle('hidden', !results);
    box.textContent = '';
    if (!results) return;

    var count = results.levels.length;
    var names = [];
    if (results.config.groupFoc === ALL_OTHERS) names.push(document.querySelector('label[for="dif-group-foc"]').textContent);
    if (results.config.nestedVar && !results.config.nestedLevel) names.push(results.config.nestedVar);
    $('dif-level-nav').classList.toggle('hidden', count < 2);
    $('dif-level-label').textContent = names.join(' · ');
    $('dif-level-count').textContent = (results.shown + 1) + ' / ' + count;

    var level = results.levels[results.shown];
    if (level.warning) {
      box.append(make('p', 'shared-notice', t(level.warning, { pair: level.groupRef + '/' + level.groupFoc })));
    }
    if (level.doMH && level.mhResults.some(function (dimResult) { return dimResult.n_min < MH_SMALL_GROUP; })) {
      box.append(make('p', 'shared-notice', t('warn_mh_small')));
    }
    if (level.doMH) box.append(methodPanel(t('mh_results_title'), level, level.mhResults, mhDimension));
    if (level.doTSW) box.append(methodPanel(t('tsw_results_title'), level, level.tswResults, tswDimension));
  }

  // A panel with the results of a method: its dimensions, side by side if they fit, and what each column means.
  function methodPanel(title, level, dimResults, drawDimension) {
    var panel = make('section', 'panel');
    var header = make('div', 'panel-header');
    var body = make('div', 'panel-block');
    var dimensions = make('div', 'dif-dimensions');
    var glossary = {};
    header.append(make('h3', 'shared-panel-title', level.level ? title + ' — ' + level.level : title));
    dimResults.forEach(function (dimResult) { dimensions.append(drawDimension(dimResult, glossary)); });
    body.append(dimensions, glossaryOf(glossary));
    panel.append(header, body);
    return panel;
  }

  function glossaryOf(glossary) {
    var details = make('details', 'shared-details');
    var list = make('dl', 'shared-glossary');
    details.append(make('summary', '', t('glossary_title')), list);
    Object.keys(glossary).forEach(function (name) { list.append(make('dt', '', name), make('dd', '', glossary[name])); });
    return details;
  }

  // Title of a dimension, with the button that saves its table, and the notes that go before the table.
  function dimensionBox(dimResult, save, notes) {
    var box = make('div', 'dif-dimension');
    var head = make('div', 'dif-dimension-head');
    var button = make('button', 'btn-outline btn-sm', 'CSV');
    button.type = 'button';
    button.title = t('export_dimension', { dim: dimResult.dimension });
    button.setAttribute('aria-label', button.title);
    button.addEventListener('click', function () { save(dimResult); });
    head.append(make('h4', '', t('dim_title', { dim: dimResult.dimension })), button);
    box.append(head);
    notes.forEach(function (note) { if (note) box.append(make('p', 'hint', note)); });
    return box;
  }

  function fmtNum(value, digits) {
    if (value === null || value === undefined || isNaN(value)) return '—';
    if (value !== 0 && Math.abs(value) < 0.5 * Math.pow(10, -digits)) return value.toExponential(2);
    return value.toFixed(digits);
  }

  // A p-value of exactly 0 is one too small for the computer to write it.
  function fmtP(value) {
    return value === 0 ? '< 1e-300' : fmtNum(value, 4);
  }

  function verdict(isVariant) {
    return make('span', 'dif-verdict' + (isVariant ? ' dif-verdict--variant' : ''), t(isVariant ? 'label_variant' : 'label_invariant'));
  }

  // Columns of the tables: name, explanation, and what a row shows, as text or as an element.
  function column(key, hint, cell) {
    return { name: t(key), hint: t(hint || key + '_hint'), cell: cell };
  }

  function verdictColumn(hint, isVariant) {
    return Object.assign(column('col_variant', hint, function (row) { return verdict(isVariant(row)); }), { isVerdict: true });
  }

  function number(key, field, digits, hint) {
    return column(key, hint, function (row) { return fmtNum(row[field], digits); });
  }

  // Each threshold keeps its own line only if the four of them do not fit in one.
  function thresholds(key, field) {
    return column(key, null, function (row) {
      return row[field] && row[field].length
        ? row[field].map(function (value) { return fmtNum(value, 2); }).join(', ')
        : '—';
    });
  }

  // The verdict goes next to the item, and the tests before the parameters: with many columns the last ones are out of
  // view until the table is scrolled.
  function resultsTable(columns, rows, isVariant, glossary) {
    var wrap = make('div', 'shared-results-table-wrap');
    var table = make('table', 'shared-results-table shared-results-table--num shared-results-table--dense shared-results-table--hover');
    var head = table.createTHead().insertRow();
    var body = table.createTBody();
    var item = make('th', '', t('col_item'));
    item.scope = 'col';
    head.append(item);
    columns.forEach(function (col) {
      var th = make('th', col.isVerdict ? 'shared-cell-center' : '', col.name);
      th.scope = 'col';
      th.title = col.hint;
      head.append(th);
      glossary[col.name] = col.hint;
    });
    rows.forEach(function (row) {
      var tr = body.insertRow();
      var name = make('th', '', row.item);
      name.scope = 'row';
      tr.append(name);
      tr.classList.toggle('dif-row-variant', isVariant(row));
      columns.forEach(function (col) {
        var td = tr.insertCell();
        if (col.isVerdict) td.className = 'shared-cell-center';
        td.append(col.cell(row));
      });
    });
    wrap.append(table);
    return wrap;
  }

  function mhIsVariant(row) { return !!row.variant; }
  function tswIsVariant(row) { return !!(row.dif || row.variant); }

  function mhDimension(dimResult, glossary) {
    // The Breslow-Day trend test runs unless the rule is MH only. Polytomous items also show the cumulative split it was
    // taken from.
    var rule = dimResult.rule || 'mh';
    var hasBDT = rule !== 'mh';
    var columns = [
      verdictColumn(hasBDT ? 'col_variant_hint_' + rule : 'col_variant_hint', mhIsVariant),
      number('col_or', 'or', 3),
      number('col_mh_chi2', 'chi2', 3),
      column('col_p_raw', null, function (row) { return fmtP(row.p_raw); }),
      column('col_p_adj', null, function (row) { return fmtP(row.p_adj); }),
    ];
    if (hasBDT && !dimResult.is_dichot) {
      columns.push(column('col_bdt_cut', null, function (row) { return row.bdt_cut === null || row.bdt_cut === undefined ? '—' : '≥ ' + row.bdt_cut; }));
    }
    if (hasBDT) {
      columns.push(
        number('col_bdt_chi2', 'bdt_chi2', 3),
        column('col_bdt_p', null, function (row) { return fmtP(row.bdt_p_adj); }),
        number('col_bdt_slope', 'bdt_slope', 3)
      );
    }

    var box = dimensionBox(dimResult, saveMH, [
      t(dimResult.converged ? 'converged' : 'not_converged', { n: dimResult.iterations }),
      rule === 'mh_bdt_split' ? t('mh_split_note', { p: dimResult.alpha }) : null,
      dimResult.matching === 'thick' ? t('mh_thick_note', { n: dimResult.n_strata }) : null,
    ]);
    if (dimResult.one_left) box.append(make('p', 'shared-notice', t('warn_mh_one_left', { item: dimResult.anchor_items[0] })));
    box.append(resultsTable(columns, dimResult.results, mhIsVariant, glossary));
    return box;
  }

  function tswDimension(dimResult, glossary) {
    // With the anchors of MH there is no anchor selection, and the columns of the test mean something else.
    var isAnchored = !!dimResult.mh_anchored;
    var testHint = function (key) { return key + (isAnchored ? '_hint_anchored' : '_hint'); };
    var columns = [
      verdictColumn(isAnchored ? 'col_variant_hint_anchored' : 'col_variant_hint_tsw', tswIsVariant),
      number('col_tsw_stat', 'X2', 2, testHint('col_tsw_stat')),
      number('col_tsw_df', 'df', 0),
      column('col_tsw_p', testHint('col_tsw_p'), function (row) { return fmtP(row.p); }),
      number('col_delta_sabic', 'delta_SABIC', 2, testHint('col_delta_sabic')),
    ];
    // When every item has DIF, only the tests mean something.
    if (!dimResult.all_dif) {
      columns.push(
        number('col_a_ref', 'a_ref', 2),
        thresholds('col_b_ref', 'b_ref'),
        number('col_a_foc', 'a_foc', 2),
        thresholds('col_b_foc', 'b_foc'),
        number('col_sids', 'SIDS', 3),
        number('col_uids', 'UIDS', 3),
        number('col_sidn', 'SIDN', 3),
        number('col_uidn', 'UIDN', 3),
        number('col_essd', 'ESSD', 3),
        number('col_theta_maxd', 'theta_maxD', 3),
        number('col_maxd', 'maxD', 3),
        number('col_mean_es_foc', 'mean_ES_foc', 3),
        number('col_mean_es_ref', 'mean_ES_ref', 3)
      );
    }

    var anchors = (dimResult.anchor_items || []).join(', ');
    var focal = (dimResult.group_params || [])[1];
    var box = dimensionBox(dimResult, saveTSW, [
      isAnchored
        ? t('tsw_anchored_note', { items: anchors })
        : dimResult.first_anchor && t('tsw_mpt_note', { items: anchors, first: dimResult.first_anchor }),
      focal && t('focal_latent_params', { mu: fmtNum(focal.mu, 3), sigma: fmtNum(focal.sigma, 3) }),
    ]);
    if (dimResult.all_dif) box.append(make('p', 'shared-notice', t('warn_all_dif')));
    box.append(resultsTable(columns, dimResult.results, tswIsVariant, glossary));
    if (!dimResult.all_dif && dimResult.test_level) box.append(testLevelFigures(dimResult.test_level, glossary));
    return box;
  }

  function testLevelFigures(values, glossary) {
    var box = make('div', 'shared-metrics');
    [
      ['STDS', 'STDS', 'tsw_stds_hint'],
      ['UTDS', 'UTDS', 'tsw_utds_hint'],
      ['UETSDS', 'UETSDS', 'tsw_uetsds_hint'],
      ['ETSSD', 'ETSSD', 'tsw_etssd_hint'],
      ['Starks.DTFR', 'Starks_DTFR', 'tsw_starks_dtfr_hint'],
      ['UDTFR', 'UDTFR', 'tsw_udtfr_hint'],
      ['UETSDN', 'UETSDN', 'tsw_uetsdn_hint'],
      [t('tsw_test_maxd'), 'test_maxD', 'tsw_test_maxd_hint'],
    ].forEach(function (metric) {
      var figure = make('p', 'shared-metric');
      var value = fmtNum(values[metric[1]], 3);
      if (metric[1] === 'test_maxD') value += ' (θ = ' + fmtNum(values.theta_maxD_test, 2) + ')';
      figure.title = t(metric[2]);
      figure.append(make('span', '', metric[0]), make('strong', '', value));
      box.append(figure);
      glossary[metric[0]] = figure.title;
    });
    return box;
  }

  // ── Files with the results ────────────────────────────────────────────────

  // Columns of the files, always in this order: name in the file and field of the result.
  var MH_COLUMNS = [
    ['OR_psi', 'or'], ['chi2', 'chi2'], ['df', 'df'], ['p_raw', 'p_raw'], ['p_adj', 'p_adj'],
    ['BDT_cut', 'bdt_cut'], ['BDT_chi2', 'bdt_chi2'], ['BDT_p_raw', 'bdt_p_raw'], ['BDT_p_adj', 'bdt_p_adj'],
    ['BDT_logOR_slope', 'bdt_slope'],
  ];
  var TSW_ITEM_COLUMNS = [
    'a_ref', 'b_ref', 'a_foc', 'b_foc', 'SIDS', 'UIDS', 'SIDN', 'UIDN', 'ESSD', 'theta_maxD', 'maxD', 'mean_ES_foc', 'mean_ES_ref',
  ].map(function (name) { return [name, name]; });
  var TSW_TEST_COLUMNS = ['X2', 'df', 'p', 'delta_SABIC'].map(function (name) { return [name, name]; });

  function headings(columns) {
    return columns.map(function (col) { return col[0]; });
  }

  // The cells of a row, or as many empty ones when there is no row.
  function cells(columns, row) {
    return columns.map(function (col) {
      var value = row ? row[col[1]] : '';
      return Array.isArray(value) ? value.join(';') : value;
    });
  }

  function saveMH(dimResult) {
    var rows = dimResult.results.map(function (row) {
      return [row.item, dimResult.dimension].concat(cells(MH_COLUMNS, row), mhIsVariant(row) ? 1 : 0);
    });
    rows.unshift(['Item', 'Dimension'].concat(headings(MH_COLUMNS), 'Variant'));
    window.SharedUiCore.downloadCsv(rows, 'MH_' + dimResult.dimension + '.csv');
  }

  function saveTSW(dimResult) {
    var columns = dimResult.all_dif ? TSW_TEST_COLUMNS : TSW_ITEM_COLUMNS.concat(TSW_TEST_COLUMNS);
    var rows = dimResult.results.map(function (row) {
      return [row.item, dimResult.dimension].concat(cells(columns, row), tswIsVariant(row) ? 1 : 0);
    });
    rows.unshift(['Item', 'Dimension'].concat(headings(columns), 'DIF'));
    if (!dimResult.all_dif && dimResult.test_level) {
      var test = dimResult.test_level;
      rows.push([], ['Test-level metrics'], ['STDS', test.STDS], ['UTDS', test.UTDS], ['UETSDS', test.UETSDS],
        ['ETSSD', test.ETSSD], ['Starks.DTFR', test.Starks_DTFR], ['UDTFR', test.UDTFR], ['UETSDN', test.UETSDN],
        ['Test.maxD', test.test_maxD], ['theta.of.max.test.D', test.theta_maxD_test]);
    }
    window.SharedUiCore.downloadCsv(rows, 'TSW_' + dimResult.dimension + '.csv');
  }

  function saveAllAsCsv() {
    var levels = results.levels;
    var hasLevels = levels.length > 1;
    var hasMH = levels.some(function (level) { return level.doMH; });
    var hasTSW = levels.some(function (level) { return level.doTSW; });
    var rows = [(hasLevels ? ['Level'] : []).concat(
      ['Dimension', 'Item'],
      hasMH ? headings(MH_COLUMNS).concat('Variant_MH') : [],
      hasTSW ? headings(TSW_ITEM_COLUMNS).concat('X2_tsw', 'df_tsw', 'p_tsw', 'delta_SABIC', 'DIF') : []
    )];

    function rowsOf(dimResults, dim) {
      var dimResult = (dimResults || []).find(function (result) { return result.dimension === dim; });
      return dimResult ? dimResult.results : [];
    }

    levels.forEach(function (level) {
      Object.keys(level.dims).forEach(function (dim) {
        var mhRows = rowsOf(level.mhResults, dim);
        var tswRows = rowsOf(level.tswResults, dim);
        var allDif = (level.tswResults || []).some(function (result) { return result.dimension === dim && result.all_dif; });
        level.dims[dim].forEach(function (item) {
          var isItem = function (row) { return row.item === item; };
          var mh = mhRows.find(isItem);
          var tsw = tswRows.find(isItem);
          if (!mh && !tsw) return;
          rows.push((hasLevels ? [level.level] : []).concat(
            [dim, item],
            hasMH ? cells(MH_COLUMNS, mh).concat(mh ? Number(mhIsVariant(mh)) : '') : [],
            hasTSW ? cells(TSW_ITEM_COLUMNS, allDif ? null : tsw).concat(cells(TSW_TEST_COLUMNS, tsw), tsw ? Number(tswIsVariant(tsw)) : '') : []
          ));
        });
      });
    });
    window.SharedUiCore.downloadCsv(rows, 'DIF_results.csv');
  }

  // ── Start ─────────────────────────────────────────────────────────────────

  function bindControls() {
    window.SharedDropZone.bind('dif-drop-zone', function (files) {
      files[0].text().then(function (text) { readData(files[0].name, text); });
    });
    $('dif-load-dichot-btn').addEventListener('click', function () { loadExample('synthetic_dichotomous.csv'); });
    $('dif-load-poly-btn').addEventListener('click', function () { loadExample('synthetic_polytomous.csv'); });
    $('dif-delimiter').addEventListener('change', function () { if (source) readData(source.name, source.text); });
    $('dif-item-type').addEventListener('change', showDetectedType);
    $('dif-group-var').addEventListener('change', fillGroups);
    $('dif-nested-var').addEventListener('change', fillNestedLevels);
    document.querySelectorAll('input[name="dif-method"]').forEach(function (radio) {
      radio.addEventListener('change', function () {
        describeMethod();
        warnSampleSize();
      });
    });
    $('dif-run-btn').addEventListener('click', runAnalysis);
    $('dif-cancel-btn').addEventListener('click', cancelAnalysis);
    $('dif-level').addEventListener('change', function () {
      results.shown = $('dif-level').selectedIndex;
      drawResults();
    });
    $('dif-export-csv-btn').addEventListener('click', saveAllAsCsv);
    $('dif-export-json-btn').addEventListener('click', function () {
      window.SharedUiCore.downloadJson(results.levels, 'DIF_results.json');
    });
  }

  function init() {
    window.SharedToolPageShell.initToolPage({
      toolId: 'DIF-AnalysisTool',
      i18nApi: I18n,
      onApplyLanguage: function () {
        describeMethod();
        showDetectedType();
        warnSampleSize();
        drawResults();
      },
    });
    bindControls();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.DIFAnalysisApp = {};
})();
