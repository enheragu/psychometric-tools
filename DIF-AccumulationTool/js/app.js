(function () {
  if (window.DIFAccumulationApp) return;

  var I18n = window.DIFAccumulationI18n;
  var t = I18n.t;
  var Simulation = window.DIFSimulation;

  var MAX_ITEMS = 80;
  var MAX_THRESHOLDS = 7;
  var THETAS = Array.from({ length: 121 }, function (_, i) { return -3 + i * 0.05; });

  // ── Examples ──────────────────────────────────────────────────────────────

  // Each item is its discrimination a and its thresholds b in both groups. `groupB` has the ones that are different
  // for group B, by number of item.
  var GRM_ITEMS = [
    [1.8, [-1.7, -0.8, 0.15, 1.05]],
    [1.4, [-1.05, -0.15, 0.35, 1.45]],
    [2.0, [-1.95, -1.05, -0.05, 0.95]],
    [1.6, [-0.9, -0.1, 0.9, 1.7]],
    [1.3, [-1.55, -0.55, 0.25, 1.35]],
    [1.9, [-1.45, -0.95, 0.45, 1.05]],
    [1.5, [-1.25, -0.35, 0.65, 1.55]],
    [1.7, [-1.0, -0.45, 0.75, 1.6]],
  ];
  var TWO_PL_ITEMS = [
    [1.2, [0.0]], [1.5, [-0.5]], [1.8, [0.3]], [1.0, [-0.8]], [1.6, [0.1]],
    [1.3, [-0.3]], [2.0, [0.6]], [1.4, [-0.6]], [1.7, [0.2]], [1.1, [-0.4]],
  ];
  var EXAMPLES = {
    'grm': { items: GRM_ITEMS, groupB: {} },
    'grm-dif': {
      items: GRM_ITEMS,
      groupB: {
        2: [1.15, [-0.35, 0.55, 1.15, 2.15]],
        4: [1.35, [-0.2, 0.65, 1.55, 2.45]],
        6: [1.65, [-0.55, 0.05, 1.2, 1.95]],
        8: [1.25, [-0.15, 0.55, 1.45, 2.25]],
      },
    },
    '2pl': { items: TWO_PL_ITEMS, groupB: {} },
    '2pl-dif': {
      items: TWO_PL_ITEMS,
      groupB: { 2: [1.5, [0.4]], 4: [1.0, [0.2]], 6: [1.3, [0.5]], 8: [1.4, [0.3]] },
    },
  };

  // ── State ─────────────────────────────────────────────────────────────────

  // Items by number: { id, a_a, b_a, hasDIF, a_b, b_b }. The ones beyond the number of items wait there in case it goes
  // up again. a_b and b_b are null until the item has parameters of its own for group B.
  var items = new Map();
  var cards = new Map();        // on the page, by number of item: { el, chart }
  var categories = 0;
  var hasOwnItems = false;      // the person has written items, and loading an example would lose them
  var bulkErrors = [];          // lines of the bulk input with a mistake: { line, key, vars }
  var configVersion = 0;        // goes up with every change, to know if the results are still those of the page
  var simulation = null;        // the last one: { config, result, version }
  var running = null;           // the one in progress

  var status = window.SharedSimStatus.create('sim-progress', t);
  var bulkStatus = window.SharedSimStatus.create('bulk-status', t);
  var histogramChart = null;
  var chartWindow, itemsView, windowView;

  function $(id) { return document.getElementById(id); }

  function numberOf(id) { return Number($(id).value); }

  // ── Items ─────────────────────────────────────────────────────────────────

  function inOrder(thresholds) {
    return thresholds.slice().sort(function (a, b) { return a - b; });
  }

  function defaultThresholds(id, isGroupB) {
    var n = categories - 1;
    var step = 2.55 / Math.max(1, n - 1) * (1 + Math.cos(id * 0.83) * 0.12);
    var start = -1.25 + Math.sin(id * 1.37) * 0.34 + (isGroupB ? 0.18 + Math.sin(id * 0.61) * 0.05 : 0);
    return inOrder(Array.from({ length: n }, function (_, i) {
      var variation = Math.sin((id + i + 1) * 1.11) * 0.08 + Math.cos((id - i + 2) * 0.73) * 0.05;
      return Number((start + i * step + variation).toFixed(2));
    }));
  }

  // The thresholds in use: one less than the categories. The others are kept in case the categories go up again, and
  // the ones that are missing get a default value.
  function thresholds(item, field) {
    var needed = categories - 1;
    if (item[field].length < needed) {
      item[field] = inOrder(item[field].concat(defaultThresholds(item.id, field === 'b_b').slice(item[field].length)));
    }
    return item[field].slice(0, needed);
  }

  function getItem(id) {
    if (!items.has(id)) {
      items.set(id, {
        id: id,
        a_a: Number((0.9 + ((id * 17) % 9) * 0.11).toFixed(2)),
        b_a: [],
        hasDIF: false,
        a_b: null,
        b_b: null,
      });
    }
    return items.get(id);
  }

  // Group B starts with the parameters of group A. It keeps its own while DIF is off, if it has any.
  function setDIF(item, hasDIF) {
    if (hasDIF && item.a_b === null) {
      item.a_b = item.a_a;
      item.b_b = item.b_a.slice();
    } else if (!hasDIF && item.a_b === item.a_a && String(item.b_b) === String(item.b_a)) {
      item.a_b = null;
      item.b_b = null;
    }
    item.hasDIF = hasDIF;
  }

  function parseNumbers(text) {
    return text.split(',')
      .map(function (part) { return part.trim(); })
      .filter(Boolean)
      .map(Number);
  }

  // ── Cards of the items ────────────────────────────────────────────────────

  function addCard(id) {
    var el = $('item-template').content.firstElementChild.cloneNode(true);
    var card = { el: el, chart: null };
    var title = el.querySelector('h3');
    title.id = 'item-' + id + '-title';
    el.setAttribute('aria-labelledby', title.id);
    el.dataset.item = id;
    el.querySelectorAll('.shared-field').forEach(function (field) {
      var input = field.querySelector('input');
      input.id = 'item-' + id + '-' + input.dataset.field;
      field.querySelector('label').htmlFor = input.id;
    });
    el.querySelector('.btn-chart-expand').addEventListener('click', function () { openItem(id); });
    window.SharedChartInteractions.attach({
      canvas: el.querySelector('canvas'),
      getChart: function () { return card.chart; },
      onActivate: function () { openItem(id); },
      readonly: true,
    });
    window.SharedI18nCore.applyToDom(I18n.getCopy(), el);
    $('item-forms').append(el);
    cards.set(id, card);
    nameCard(id);
    return card;
  }

  function removeCard(id) {
    var card = cards.get(id);
    if (card.chart) card.chart.destroy();
    card.el.remove();
    cards.delete(id);
  }

  function nameCard(id) {
    var el = cards.get(id).el;
    el.querySelector('h3').textContent = t('item_title', { n: id });
    el.querySelector('.btn-chart-expand').setAttribute('aria-label', t('aria_open_item_chart', { n: id }));
  }

  // Writes the parameters of the item in its fields. Emptied later, a field goes back to them.
  function fillCard(id) {
    var el = cards.get(id).el;
    var item = getItem(id);
    el.querySelectorAll('input[data-field]').forEach(function (input) {
      var field = input.dataset.field;
      var value = item[field] === null ? '' : field.charAt(0) === 'b' ? thresholds(item, field).join(', ') : String(item[field]);
      input.defaultValue = value;
      input.value = value;
    });
    el.querySelector('.shared-switch__input').checked = item.hasDIF;
    el.querySelector('[data-only-dif]').classList.toggle('hidden', !item.hasDIF);
  }

  function drawCard(id) {
    var card = cards.get(id);
    if (card.chart) card.chart.destroy();
    card.chart = createItemChart(card.el.querySelector('canvas'), getItem(id), itemsView.get(), false);
  }

  function drawCards() {
    cards.forEach(function (_card, id) { drawCard(id); });
    drawCurvesLegend();
  }

  // As many cards as items, with as many thresholds as the categories need.
  function updateItems() {
    var count = numberOf('num-items');
    categories = numberOf('num-cats');
    Array.from(cards.keys()).forEach(function (id) { if (id > count) removeCard(id); });
    for (var id = 1; id <= count; id += 1) {
      if (!cards.has(id)) addCard(id);
      fillCard(id);
    }
    showModel();
    drawCards();
    configChanged();
  }

  function showModel() {
    $('model-indicator').textContent = t(categories === 2 ? 'model_indicator_2pl' : 'model_indicator_grm');
  }

  // While the person types, only the chart follows. When they leave the field, it shows the numbers that are used.
  function onItemInput(event) {
    var input = event.target;
    var id = Number(input.closest('[data-item]').dataset.item);
    var item = getItem(id);
    var field = input.dataset.field;
    if (!field) {
      setDIF(item, input.checked);
    } else if (field.charAt(0) === 'b') {
      var typed = parseNumbers(input.value);
      if (typed.length && typed.every(Number.isFinite)) item[field] = inOrder(typed.slice(0, categories - 1));
    } else if (Number(input.value) > 0) {
      item[field] = Number(input.value);
    }
    if (event.type === 'change') fillCard(id);
    drawCard(id);
    hasOwnItems = true;
    configChanged();
  }

  // ── Curves of the items ───────────────────────────────────────────────────

  function curveNames(view) {
    var isCumulative = view === 'cumulative';
    return Array.from({ length: isCumulative ? categories - 1 : categories }, function (_, i) {
      return isCumulative ? 'P≥' + (i + 2) : 'Cat ' + (i + 1);
    });
  }

  function curveColor(index) {
    var palette = window.SharedChartLegend.getDataPalette();
    return palette[index % palette.length];
  }

  function createItemChart(canvas, item, view, isLarge) {
    var shared = window.SharedChartLegend;
    var theme = shared.getChartTheme();
    var probabilities = view === 'cumulative' ? Simulation.cumulativeProbabilities : Simulation.categoryProbabilities;
    var names = curveNames(view);
    var datasets = [];
    (item.hasDIF ? ['a', 'b'] : ['a']).forEach(function (group) {
      probabilities(THETAS, item['a_' + group], thresholds(item, 'b_' + group)).forEach(function (curve, i) {
        datasets.push({
          label: group.toUpperCase() + ' · ' + names[i],
          data: curve.map(function (p, j) { return { x: THETAS[j], y: p }; }),
          borderColor: curveColor(i),
          borderWidth: 1.9,
          borderDash: group === 'b' ? [6, 4] : undefined,
          pointRadius: 0,
        });
      });
    });
    return new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { datasets: datasets },
      options: shared.buildChartOptions({
        theme: theme,
        parsing: false,
        interaction: { mode: 'nearest', intersect: false },
        scales: {
          x: shared.buildLinearScale('θ', -3, 3, { ticks: { maxTicksLimit: 7 } }),
          y: shared.buildLinearScale(t(view === 'cumulative' ? 'y_cumulative' : 'y_category'), 0, 1, { ticks: { maxTicksLimit: 5 } }),
        },
        plugins: {
          legend: shared.createLegendOptions({ display: isLarge }),
          tooltip: shared.createTooltipOptions({ enabled: isLarge }),
        },
      }),
    });
  }

  // The small charts share one legend.
  function drawCurvesLegend() {
    $('curves-legend').replaceChildren.apply($('curves-legend'), curveNames(itemsView.get()).map(function (name, i) {
      var entry = document.createElement('span');
      var swatch = document.createElement('span');
      entry.className = 'shared-chart-legend-item';
      swatch.className = 'shared-chart-legend-swatch';
      swatch.style.borderColor = swatch.style.background = curveColor(i);
      entry.append(swatch, name);
      return entry;
    }));
  }

  function openItem(id) {
    windowView.set(itemsView.get());
    $('window-view').classList.remove('hidden');
    chartWindow.open({
      title: function () { return t('item_curves_title', { n: id }); },
      draw: function (canvas) { return createItemChart(canvas, getItem(id), windowView.get(), true); },
    });
  }

  // ── Examples and bulk input ───────────────────────────────────────────────

  function setTest(count, thresholdCount) {
    $('num-items').value = count;
    $('num-cats').value = thresholdCount + 1;
    updateItems();
  }

  function loadExample(name) {
    var example = EXAMPLES[name];
    if (hasOwnItems && !window.confirm(t('preset_confirm'))) return;
    example.items.forEach(function (parameters, index) {
      var id = index + 1;
      var own = example.groupB[id];
      items.set(id, {
        id: id,
        a_a: parameters[0],
        b_a: parameters[1].slice(),
        hasDIF: !!own,
        a_b: own ? own[0] : null,
        b_b: own ? own[1].slice() : null,
      });
    });
    setTest(example.items.length, example.items[0][1].length);
    hasOwnItems = false;
  }

  // A line is "item;group;a;b1,b2,…", or "1B;a;b1,b2,…" with the item and the group together. Returns { id, group, a, b },
  // or { key } with what is wrong.
  function parseBulkLine(text) {
    var parts = text.split(';').map(function (part) { return part.trim(); }).filter(Boolean);
    if (parts.length === 3) {
      var together = parts[0].match(/^(\d+)([ab]?)$/i);
      if (!together) return { key: 'bulk_line_err_item' };
      parts.splice(0, 1, together[1], together[2] || 'A');
    }
    if (parts.length !== 4) return { key: 'bulk_line_err_format' };
    var id = Number(parts[0]);
    var a = Number(parts[2]);
    var b = parseNumbers(parts[3]);
    if (!Number.isInteger(id) || id < 1 || id > MAX_ITEMS) return { key: 'bulk_line_err_item' };
    if (!/^[ab]$/i.test(parts[1])) return { key: 'bulk_line_err_group' };
    if (!(a > 0)) return { key: 'bulk_line_err_a' };
    if (!b.length || b.length > MAX_THRESHOLDS || !b.every(Number.isFinite)) return { key: 'bulk_line_err_b' };
    return { id: id, group: parts[1].toUpperCase(), a: a, b: inOrder(b) };
  }

  function applyBulkInput() {
    var lines = [];
    bulkErrors = [];
    $('bulk-input').value.split(/\r?\n/).forEach(function (text, index) {
      if (!text.trim() || text.trim().charAt(0) === '#') return;
      var line = Object.assign(parseBulkLine(text), { line: index + 1 });
      (line.key ? bulkErrors : lines).push(line);
    });
    var most = Math.max.apply(null, lines.map(function (line) { return line.b.length; }));
    lines.forEach(function (line) {
      if (line.b.length < most) bulkErrors.push({ line: line.line, key: 'bulk_line_err_count', vars: { n: line.b.length, max: most } });
    });
    bulkErrors.sort(function (a, b) { return a.line - b.line; });
    drawBulkErrors();
    if (bulkErrors.length || !lines.length) {
      bulkStatus.show(bulkErrors.length ? 'bulk_error' : 'bulk_no_valid_lines', null, { type: 'error' });
      return;
    }

    // An item of the list has DIF only if there is a line for group B.
    lines.forEach(function (line) {
      if (line.group === 'A') Object.assign(getItem(line.id), { a_a: line.a, b_a: line.b, hasDIF: false, a_b: null, b_b: null });
    });
    lines.forEach(function (line) {
      if (line.group === 'B') Object.assign(getItem(line.id), { hasDIF: true, a_b: line.a, b_b: line.b });
    });
    var count = Math.max.apply(null, lines.map(function (line) { return line.id; }));
    setTest(count, most);
    hasOwnItems = true;
    bulkStatus.show('bulk_applied', { n: lines.length, items: count }, { type: 'ok' });
  }

  function drawBulkErrors() {
    var list = $('bulk-errors');
    list.classList.toggle('hidden', !bulkErrors.length);
    list.replaceChildren.apply(list, bulkErrors.map(function (error) {
      var entry = document.createElement('li');
      entry.textContent = t('bulk_line_prefix', { line: error.line, reason: t(error.key, error.vars) });
      return entry;
    }));
  }

  // ── Simulation ────────────────────────────────────────────────────────────

  function readConfig() {
    return {
      nA: numberOf('n-group-a'),
      nB: numberOf('n-group-b'),
      simulations: numberOf('n-simulations'),
      categories: categories,
      items: Array.from(cards.keys()).map(function (id) {
        var item = getItem(id);
        return {
          id: id,
          a_a: item.a_a,
          b_a: thresholds(item, 'b_a'),
          hasDIF: item.hasDIF,
          a_b: item.hasDIF ? item.a_b : null,
          b_b: item.hasDIF ? thresholds(item, 'b_b') : null,
        };
      }),
    };
  }

  async function runSimulation() {
    if (running) return;
    var config = readConfig();
    var version = configVersion;
    var start = Date.now();
    function showProgress(fraction) {
      status.show('sim_running', { n: config.simulations }, { busy: 'background', progress: fraction });
    }
    showProgress(0);
    try {
      setRunning(Simulation.run(config, showProgress));
      var result = await running.finished;
      setRunning(null);
      simulation = { config: config, result: result, version: version };
      showResults();
      status.show('sim_done', { time: window.SharedSimStatus.duration(Date.now() - start) }, { type: 'ok' });
    } catch (error) {
      console.error('[DIFAccumulation]', error);
      setRunning(null);
      status.show('sim_error', null, { type: 'error' });
    }
  }

  function setRunning(next) {
    running = next;
    $('btn-simulate').disabled = !!next;
    $('btn-cancel').classList.toggle('hidden', !next);
  }

  function cancelSimulation() {
    if (!running) return;
    running.cancel();
    setRunning(null);
    status.show('sim_canceled');
  }

  function configChanged() {
    configVersion += 1;
    showIfOutdated();
  }

  function showIfOutdated() {
    $('sim-outdated').classList.toggle('hidden', !simulation || simulation.version === configVersion);
  }

  // ── Results ───────────────────────────────────────────────────────────────

  function showResults() {
    if (!simulation) return;
    var result = simulation.result;
    $('sim-results').classList.remove('hidden');
    $('btn-export-csv').disabled = false;
    $('btn-export-json').disabled = false;
    $('sim-mean-a').textContent = result.meanA.toFixed(3);
    $('sim-mean-b').textContent = result.meanB.toFixed(3);
    $('sim-cohens-d').textContent = result.cohensD.toFixed(3);
    $('sim-hist-title').textContent = t(simulation.config.simulations === 1 ? 'sim_hist_title' : 'sim_means_title');
    showIfOutdated();
    if (histogramChart) histogramChart.destroy();
    histogramChart = createHistogram($('sim-hist-canvas'));
  }

  // With one simulation, the scores of its people. With several, the mean score of each one.
  function createHistogram(canvas) {
    var shared = window.SharedHistogramNormalChart;
    var colors = window.SharedChartLegend.getDataColors();
    var config = simulation.config;
    var result = simulation.result;
    var a = { label: t('sim_group_a'), color: colors.blue };
    var b = { label: t('sim_group_b'), color: colors.red };
    if (config.simulations === 1) {
      return shared.createDiscreteHistogramChart({
        canvas: canvas,
        groups: [Object.assign(a, { scores: result.scoresA }), Object.assign(b, { scores: result.scoresB })],
        maxScore: maxScoreOf(config),
        normalLabel: t('sim_fit_ogive'),
        xTitle: t('sim_hist_x'),
        yTitle: t('sim_hist_y'),
      });
    }
    return shared.createContinuousHistogramChart({
      canvas: canvas,
      series: [Object.assign(a, { values: result.meansA }), Object.assign(b, { values: result.meansB })],
      normalLabel: t('sim_fit_ogive'),
      xTitle: t('sim_means_hist_x'),
      yTitle: t('sim_means_hist_y'),
    });
  }

  function maxScoreOf(config) {
    return config.items.length * (config.categories - 1);
  }

  function openHistogram() {
    $('window-view').classList.add('hidden');
    chartWindow.open({
      title: function () { return $('sim-hist-title').textContent; },
      draw: createHistogram,
    });
  }

  // ── Files with the results ────────────────────────────────────────────────

  function fileName(extension) {
    return 'dif-accumulation-export-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.' + extension;
  }

  function modelOf(config) {
    return config.categories === 2 ? '2PL' : 'GRM';
  }

  function countScores(scores, maxScore) {
    var counts = new Array(maxScore + 1).fill(0);
    scores.forEach(function (score) { counts[score] += 1; });
    return counts;
  }

  function saveCsv() {
    var config = simulation.config;
    var result = simulation.result;
    var countsA = countScores(result.scoresA, maxScoreOf(config));
    var countsB = countScores(result.scoresB, maxScoreOf(config));
    var rows = [
      ['section', 'metric', 'value'],
      ['summary', 'lang', I18n.getLang()],
      ['summary', 'n_group_a', config.nA],
      ['summary', 'n_group_b', config.nB],
      ['summary', 'n_simulations', config.simulations],
      ['summary', 'items', config.items.length],
      ['summary', 'categories', config.categories],
      ['summary', 'mean_a', result.meanA.toFixed(6)],
      ['summary', 'mean_b', result.meanB.toFixed(6)],
      ['summary', 'delta_raw', (result.meanB - result.meanA).toFixed(6)],
      ['summary', 'cohens_d', result.cohensD.toFixed(6)],
      ['summary', 'irt_model', modelOf(config)],
      [],
      ['item', 'group', 'a', 'b_thresholds'],
    ];
    config.items.forEach(function (item) {
      rows.push([item.id, 'A', item.a_a, item.b_a.join('|')]);
      if (item.hasDIF) rows.push([item.id, 'B', item.a_b, item.b_b.join('|')]);
    });
    if (config.simulations > 1) {
      rows.push([], ['simulation', 'mean_a', 'mean_b', 'cohens_d']);
      result.meansA.forEach(function (meanA, i) {
        rows.push([i + 1, meanA.toFixed(6), result.meansB[i].toFixed(6), result.ds[i].toFixed(6)]);
      });
    }
    // Scores of the last simulation.
    rows.push([], ['score', 'freq_a', 'freq_b', 'prop_a', 'prop_b']);
    countsA.forEach(function (count, score) {
      rows.push([score, count, countsB[score], (count / config.nA).toFixed(8), (countsB[score] / config.nB).toFixed(8)]);
    });
    window.SharedUiCore.downloadCsv(rows, fileName('csv'));
  }

  function saveJson() {
    var config = simulation.config;
    var result = simulation.result;
    window.SharedUiCore.downloadJson({
      exported_at_utc: new Date().toISOString(),
      lang: I18n.getLang(),
      simulation: {
        n_group_a: config.nA,
        n_group_b: config.nB,
        n_simulations: config.simulations,
        items: config.items.length,
        categories: config.categories,
        mean_a: result.meanA,
        mean_b: result.meanB,
        delta_raw: result.meanB - result.meanA,
        cohens_d: result.cohensD,
        irt_model: modelOf(config),
      },
      item_parameters: config.items.map(function (item) {
        return {
          item: item.id,
          group_a: { a: item.a_a, b: item.b_a },
          group_b: item.hasDIF ? { a: item.a_b, b: item.b_b } : null,
        };
      }),
      // One value per simulation.
      by_simulation: { mean_a: result.meansA, mean_b: result.meansB, cohens_d: result.ds },
      // Scores of the last simulation, one per person.
      score_samples: { group_a: result.scoresA, group_b: result.scoresB },
    }, fileName('json'));
  }

  // ── Start ─────────────────────────────────────────────────────────────────

  function bindControls() {
    ['num-items', 'num-cats'].forEach(function (id) { $(id).addEventListener('change', updateItems); });
    ['n-group-a', 'n-group-b', 'n-simulations'].forEach(function (id) { $(id).addEventListener('change', configChanged); });
    $('item-forms').addEventListener('input', onItemInput);
    $('item-forms').addEventListener('change', onItemInput);
    $('example-buttons').addEventListener('click', function (event) {
      if (event.target.dataset.example) loadExample(event.target.dataset.example);
    });
    $('btn-apply-bulk').addEventListener('click', applyBulkInput);
    $('btn-simulate').addEventListener('click', runSimulation);
    $('btn-cancel').addEventListener('click', cancelSimulation);
    $('btn-export-csv').addEventListener('click', saveCsv);
    $('btn-export-json').addEventListener('click', saveJson);
    $('btn-expand-hist').addEventListener('click', openHistogram);
    window.SharedChartInteractions.attach({
      canvas: $('sim-hist-canvas'),
      getChart: function () { return histogramChart; },
      onActivate: openHistogram,
      readonly: true,
    });
  }

  function init() {
    chartWindow = window.SharedChartInteractions.createWindow('chart-modal-overlay');
    itemsView = window.SharedUiCore.bindSegmented('items-view', drawCards);
    windowView = window.SharedUiCore.bindSegmented('window-view', chartWindow.redraw);
    window.SharedToolPageShell.initToolPage({
      toolId: 'DIF-AccumulationTool',
      i18nApi: I18n,
      onApplyLanguage: function () {
        cards.forEach(function (_card, id) { nameCard(id); });
        showModel();
        drawBulkErrors();
        drawCards();
        showResults();
      },
      onApplyTheme: function () {
        drawCards();
        showResults();
        chartWindow.redraw();
      },
    });
    updateItems();
    bindControls();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.DIFAccumulationApp = {};
})();
