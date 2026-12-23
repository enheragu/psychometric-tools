/**
 * charts.js — Charts of the results. Each function draws its chart on a canvas, of the page or of the window, and
 * returns it.
 */
const Charts = (() => {
  const Shared = window.SharedChartLegend;
  const t = I18n.t;

  // ── HDI: logistic regression ──────────────────────────────────────

  function regression(canvas, model) {
    const colors = Shared.getDataColors();
    const countries = label => model.samples.filter(s => s.label === label).map(s => ({ x: s.hdi, y: label, iso3: s.iso3 }));
    const points = { pointRadius: 4, pointHoverRadius: 6 };

    return new Chart(canvas, {
      type: 'scatter',
      data: {
        datasets: [
          {
            type: 'line',
            label: t('chart_sigmoid'),
            data: model.sigmoidCurve,
            borderColor: colors.green,
            borderWidth: 2.4,
            pointRadius: 0,
            pointHoverRadius: 0,
            pointHitRadius: 8,
            order: 1,
          },
          { label: t('chart_scatter_sel'), data: countries(1), backgroundColor: Shared.withAlpha(colors.blue, 0.72), ...points, order: 2 },
          { label: t('chart_scatter_nsel'), data: countries(0), backgroundColor: Shared.withAlpha(colors.gray, 0.5), ...points, order: 3 },
        ],
      },
      options: Shared.buildChartOptions({
        interaction: { mode: 'point', intersect: true },
        plugins: {
          legend: Shared.createLegendOptions({ position: 'top' }),
          tooltip: Shared.createTooltipLabelOptions({
            label: ({ dataset, raw }) => {
              const figures = `${t('hdi_abbr')}: ${raw.x.toFixed(3)} · p: ${raw.y.toFixed(3)}`;
              if (!raw.iso3) return `${dataset.label} · ${figures}`;
              return `${Data.getCountryLabel(raw.iso3, I18n.getLang())} (${raw.iso3}) — ${dataset.label} · ${figures}`;
            },
          }),
        },
        scales: {
          x: Shared.buildLinearScale(t('chart_x'), Math.max(0, model.hdiMin - 0.03), Math.min(1, model.hdiMax + 0.03)),
          y: Shared.buildLinearScale(t('chart_y'), -0.06, 1.06),
        },
      }),
    });
  }

  // ── HDI: ROC curve ────────────────────────────────────────────────

  function roc(canvas, model) {
    const colors = Shared.getDataColors();
    return new Chart(canvas, {
      type: 'line',
      data: {
        datasets: [
          {
            label: `${t('roc_curve')} (AUC=${model.auc.toFixed(3)})`,
            data: model.rocCurve.map(({ fpr, tpr, threshold }) => ({ x: fpr, y: tpr, threshold })),
            borderColor: colors.green,
            borderWidth: 2.4,
            pointRadius: 0,
          },
          {
            label: t('roc_random'),
            data: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
            borderColor: colors.gray,
            borderWidth: 1.5,
            borderDash: [6, 4],
            pointRadius: 0,
          },
        ],
      },
      options: Shared.buildChartOptions({
        interaction: { mode: 'nearest', intersect: false, axis: 'xy' },
        plugins: {
          legend: Shared.createLegendOptions({ position: 'top' }),
          tooltip: Shared.createTooltipLabelOptions({
            filter: item => item.datasetIndex === 0,
            label: ({ raw }) => `FPR: ${raw.x.toFixed(3)} · TPR: ${raw.y.toFixed(3)} · ${t('roc_threshold')}: ${raw.threshold.toFixed(3)}`,
          }),
        },
        scales: {
          x: Shared.buildLinearScale(t('roc_x'), 0, 1),
          y: Shared.buildLinearScale(t('roc_y'), 0, 1),
        },
      }),
    });
  }

  // ── Income groups: reference distributions and observed shares ────

  const VIOLIN_HALF_WIDTH = 0.4;   // on the axis of the groups, one unit apart

  /**
   * Half outline of a violin: kernel density of the shares, from 0 to 1.
   * @param {Float64Array} shares - sorted
   * @param {number} sampleSize - countries of each subsample. The shares are multiples of 100 / sampleSize
   * @returns {Array<{ share: number, width: number }>}
   */
  function violinOutline(shares, sampleSize, bins = 48) {
    const n = shares.length;
    const counts = new Map();
    for (const share of shares) counts.set(share, (counts.get(share) || 0) + 1);

    const lowest = shares[0];
    const highest = shares[n - 1];
    let mean = 0;
    let variance = 0;
    for (const [share, count] of counts) mean += share * count / n;
    for (const [share, count] of counts) variance += (share - mean) ** 2 * count / n;

    // Silverman's rule, but wide enough to join each share with the next: narrower, the outline would show a bump per share.
    const bandwidth = Math.max(1.06 * Math.sqrt(variance) * n ** -0.2, 0.6 * 100 / sampleSize);
    const from = Math.max(0, lowest - 2 * bandwidth);
    const to = Math.min(100, highest + 2 * bandwidth);
    const outline = Array.from({ length: bins }, (_, i) => {
      const share = from + (to - from) * i / (bins - 1);
      let width = 0;
      for (const [other, count] of counts) width += count * Math.exp(-(((other - share) / bandwidth) ** 2) / 2);
      return { share, width };
    });
    const widest = Math.max(...outline.map(point => point.width));
    return outline.map(({ share, width }) => ({ share, width: width / widest }));
  }

  /** Closed shape of the part of a violin between two shares, around the position of its group. */
  function violinShape(outline, position, from, to) {
    const widthAt = share => {
      const next = Math.max(1, outline.findIndex(point => point.share >= share));
      const a = outline[next - 1];
      const b = outline[next];
      return a.width + (b.width - a.width) * (share - a.share) / (b.share - a.share);
    };
    const inside = outline.filter(point => point.share > from && point.share < to);
    const side = [{ share: from, width: widthAt(from) }, ...inside, { share: to, width: widthAt(to) }];
    const at = (point, sign) => ({ x: position + sign * point.width * VIOLIN_HALF_WIDTH, y: point.share });
    return [...side.map(point => at(point, 1)), ...side.reverse().map(point => at(point, -1))];
  }

  // Chart.js has no violins: this fills the points of the datasets marked with `isViolin` as a closed shape.
  const violinPlugin = {
    id: 'violins',
    beforeDatasetDraw(chart, { index }) {
      const dataset = chart.data.datasets[index];
      if (!dataset.isViolin) return true;
      const { ctx, chartArea, scales } = chart;
      ctx.save();
      ctx.beginPath();
      ctx.rect(chartArea.left, chartArea.top, chartArea.width, chartArea.height);
      ctx.clip();
      ctx.beginPath();
      dataset.data.forEach(({ x, y }) => ctx.lineTo(scales.x.getPixelForValue(x), scales.y.getPixelForValue(y)));
      ctx.closePath();
      ctx.fillStyle = dataset.backgroundColor;
      ctx.strokeStyle = dataset.borderColor;
      ctx.lineWidth = dataset.borderWidth;
      ctx.lineJoin = 'round';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return false;   // its points are not drawn
    },
  };

  // The three things of the chart, whatever the group.
  const INCOME_PARTS = [
    { part: 'central', key: 'income_chart_ci', fill: 0.75, line: 0.55 },
    { part: 'whole', key: 'income_chart_violin', fill: 0.25, line: 0.4 },
    { part: 'observed', key: 'income_chart_observed' },
  ];

  function income(canvas, { groups, sampleSize }) {
    const theme = Shared.getChartTheme();
    const surface = Shared.getTokenColor('--clr-surface', '#fff');
    const gray = Shared.getDataColors().gray;
    const names = groups.map(({ key }) => t(`income_group_${key}`));

    const violins = groups.flatMap((group, i) => {
      const outline = violinOutline(group.distribution, sampleSize);
      const color = Colors.income(group.key);
      const limits = { central: [group.p025, group.p975], whole: [outline[0].share, outline[outline.length - 1].share] };
      return INCOME_PARTS.slice(0, 2).map(({ part, fill, line }) => ({
        part,
        group: i,
        isViolin: true,
        data: violinShape(outline, i, ...limits[part]),
        backgroundColor: Shared.withAlpha(color, fill),
        borderColor: Shared.withAlpha(theme.text, line),   // that of the pale groups would not be seen on the page
        borderWidth: 1,
        pointRadius: 0,
        order: part === 'whole' ? 3 : 2,
      }));
    });

    const observed = {
      part: 'observed',
      data: groups.map((group, i) => ({ x: i, y: group.observedPct })),
      backgroundColor: theme.text,
      borderColor: surface,
      borderWidth: 1.5,
      pointStyle: 'rectRot',
      pointRadius: 7,
      pointHoverRadius: 9,
      pointHitRadius: 12,
      clip: false,   // whole at 0% and 100%
      order: 1,
    };

    const datasetsOf = (chart, part) => chart.data.datasets.map((_, i) => i).filter(i => chart.data.datasets[i].part === part);

    return new Chart(canvas, {
      type: 'scatter',
      plugins: [violinPlugin],
      data: { datasets: [...violins, observed] },
      options: Shared.buildChartOptions({
        interaction: { mode: 'nearest', intersect: true },
        plugins: {
          legend: Shared.createLegendOptions({
            position: 'top',
            labels: {
              generateLabels: chart => INCOME_PARTS.map(({ part, key, fill, line }) => ({
                part,
                text: t(key),
                fontColor: theme.text,
                fillStyle: part === 'observed' ? theme.text : Shared.withAlpha(gray, fill),
                strokeStyle: Shared.withAlpha(theme.text, line ?? 1),
                lineWidth: 1,
                pointStyle: part === 'observed' ? 'rectRot' : 'circle',
                hidden: datasetsOf(chart, part).every(i => !chart.isDatasetVisible(i)),
              })),
            },
            onClick: (_event, item, { chart }) => {
              datasetsOf(chart, item.part).forEach(i => chart.setDatasetVisibility(i, item.hidden));
              chart.update();
            },
          }),
          tooltip: Shared.createTooltipLabelOptions({
            label: ({ dataIndex: i }) => [
              `${names[i]} · ${t('income_chart_observed')}: ${groups[i].observedPct.toFixed(1)}%`,
              `${t('income_chart_ci')}: ${groups[i].p025.toFixed(1)}% – ${groups[i].p975.toFixed(1)}%`,
            ],
          }),
        },
        scales: {
          x: Shared.buildLinearScale('', -0.6, groups.length - 0.4, {
            grid: { display: false },
            ticks: { stepSize: 1, autoSkip: false, callback: value => names[value] ?? '' },
          }),
          y: Shared.buildLinearScale(t('income_chart_y'), 0, undefined, { ticks: { callback: value => `${value}%` } }),
        },
      }),
    });
  }

  /** Fade the violins of every group but one, or none with null. */
  function highlightIncomeGroup(chart, group) {
    for (const dataset of chart.data.datasets) {
      if (!dataset.isViolin) continue;
      const { fill, line } = INCOME_PARTS.find(({ part }) => part === dataset.part);
      const fade = group === null || dataset.group === group ? 1 : 0.15;
      dataset.backgroundColor = Shared.withAlpha(dataset.backgroundColor, fill * fade);
      dataset.borderColor = Shared.withAlpha(dataset.borderColor, line * fade);
    }
    chart.update('none');
  }

  return { regression, roc, income, highlightIncomeGroup };
})();
