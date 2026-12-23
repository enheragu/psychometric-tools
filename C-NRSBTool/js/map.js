/**
 * map.js — World map, colored by HDI or income group, where a click selects a country.
 *
 * The outlines are in data/world-map.json (scripts/build_world_map.py), and the colors that are not data, in the
 * --map-* variables of the stylesheet.
 */
const MapView = (() => {
  const WORLD = [[-57, -180], [83, 180]];
  const canHover = window.matchMedia('(hover: hover)').matches;

  let _map = null;
  let _outlines = null;
  let _selected = new Set();
  let _colorMode = 'hdi';          // 'hdi' | 'income'
  let _isHighlighted = null;       // function({ iso3 }) → bool; the other territories fade while it is set

  /**
   * @param {string} containerId
   * @param {Set<string>} selected - ISO-3 codes selected on the page. The map only reads them, in every refresh()
   * @param {(iso3: string) => void} onToggle
   */
  async function init(containerId, selected, onToggle) {
    const res = await fetch('data/world-map.json');
    if (!res.ok) throw new Error('Unable to load data/world-map.json');
    const world = await res.json();

    _selected = selected;
    _map = L.map(containerId, { minZoom: 0, maxZoom: 6, zoomSnap: 0.25, scrollWheelZoom: false }).fitBounds(WORLD);
    // The wheel moves the page until the person uses the map.
    _map.on('focus', () => _map.scrollWheelZoom.enable());
    _map.on('blur', () => _map.scrollWheelZoom.disable());
    // Leaflet names its zoom buttons in English. The page translates them as it does with its own texts.
    const zoom = _map.zoomControl.getContainer();
    for (const way of ['in', 'out']) {
      const key = `map_zoom_${way}`;
      Object.assign(zoom.querySelector(`.leaflet-control-zoom-${way}`).dataset, { i18nTitle: key, i18nAriaLabel: key });
    }
    window.SharedI18nCore.applyToDom(I18n.getCopy(), zoom);

    _outlines = L.geoJSON(world, {
      attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>',
      style: _style,
      onEachFeature: ({ properties }, layer) => {
        layer.bindTooltip(() => _tooltip(properties), { sticky: true });
        if (Data.COUNTRY_BY_ISO3[properties.iso3]) layer.on('click', () => onToggle(properties.iso3));
        if (canHover) {
          layer.on('mouseover', () => highlight(other => other === properties));
          layer.on('mouseout', () => highlight(null));
        }
      },
    }).addTo(_map);
  }

  function _style({ properties }) {
    const country = Data.COUNTRY_BY_ISO3[properties.iso3];
    const isSelected = Boolean(country) && _selected.has(country.iso3);
    const byData = _colorMode === 'income' ? Colors.income(country?.incomeGroup) : country && Colors.hdi(country.hdi);
    return {
      fillColor: isSelected ? 'var(--map-selected)' : byData ?? 'var(--map-no-data)',
      fillOpacity: _isHighlighted && !_isHighlighted(properties) ? 0.2 : 1,
      color: isSelected ? 'var(--map-selected-border)' : 'var(--map-border)',
      weight: isSelected ? 1.5 : 0.6,
    };
  }

  function _tooltip(properties) {
    const country = Data.COUNTRY_BY_ISO3[properties.iso3];
    const withYear = (text, year) => (year ? `${text} (${year})` : text);
    const lines = [
      `<strong>${Data.getCountryLabel(properties.iso3, I18n.getLang(), properties)}</strong>`,
      country ? withYear(I18n.t('tooltip_hdi', { hdi: country.hdi.toFixed(3) }), country.hdiYear) : I18n.t('no_hdi_data'),
    ];
    if (country?.incomeGroup) lines.push(withYear(I18n.t(`income_group_${country.incomeGroup}`), country.incomeYear));
    return lines.join('<br>');
  }

  /** Paint again after a change of the selection. */
  function refresh() {
    _outlines?.setStyle(_style);
  }

  function setColorMode(mode) {
    _colorMode = mode;
    refresh();
  }

  /** Fade every territory but the ones that `test` accepts, or none with null. */
  function highlight(test) {
    _isHighlighted = test;
    refresh();
  }

  return { init, refresh, setColorMode, highlight };
})();
