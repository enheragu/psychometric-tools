/**
 * colors.js — Colors of the HDI and of the income groups, for the map, its legend, the list, and the charts.
 */
const Colors = (() => {

  // From low to high HDI: [HDI, [r, g, b]]
  const RAMP = [
    [0.0, [215,  25,  28]],
    [0.2, [253, 174,  97]],
    [0.4, [255, 255, 191]],
    [0.6, [217, 239, 139]],
    [0.8, [145, 207,  96]],
    [1.0, [ 26, 152,  80]],
  ];

  function hdi(value) {
    const next = Math.max(1, RAMP.findIndex(([at]) => value <= at));
    const [from, low] = RAMP[next - 1];
    const [to, high] = RAMP[next];
    const t = (value - from) / (to - from);
    return `rgb(${low.map((channel, i) => Math.round(channel + t * (high[i] - channel)))})`;
  }

  // The income groups are four points of the same ramp.
  const INCOME = { low: hdi(0.10), lower_middle: hdi(0.35), upper_middle: hdi(0.65), high: hdi(0.90) };
  const income = group => INCOME[group];

  const hdiGradient = `linear-gradient(to right, ${RAMP.map(([at, rgb]) => `rgb(${rgb}) ${at * 100}%`).join(', ')})`;

  return { hdi, income, hdiGradient };
})();
