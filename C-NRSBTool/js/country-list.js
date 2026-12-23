/**
 * country-list.js — List of countries with a checkbox each, with its order and its filter.
 */
const CountryList = (() => {
  const _rows = new Map();          // ISO-3 → { country, name, el, checkbox, position }
  let _selected = new Set();
  const _divider = document.createElement('div');   // between the selected countries and the rest
  _divider.className = 'cb-divider';
  let _list, _order, _search;
  let _hasToMove = false;           // a country changed of group and waits to be moved

  /**
   * @param {Set<string>} selected - ISO-3 codes selected on the page. The list only reads them
   * @param {(iso3: string) => void} onToggle
   */
  function init(selected, onToggle) {
    _selected = selected;
    _list = document.getElementById('country-list');
    _order = document.getElementById('list-order');
    _search = document.getElementById('list-search');

    const template = document.getElementById('country-template').content;
    for (const country of Data.COUNTRY_DATA) {
      const el = template.firstElementChild.cloneNode(true);
      const row = { country, el, checkbox: el.querySelector('input'), position: el.querySelector('.cb-idx') };
      row.checkbox.addEventListener('change', () => {
        _hasToMove = true;
        onToggle(country.iso3);
      });
      _rows.set(country.iso3, row);
    }

    // The selected countries go first, but a row does not move from under the pointer or the focus: it waits until
    // both leave the list.
    _list.addEventListener('mouseleave', () => { if (_hasToMove) _arrange(); });
    _list.addEventListener('focusout', event => {
      if (_hasToMove && !_list.contains(event.relatedTarget) && !_list.matches(':hover')) _arrange();
    });
    _order.addEventListener('change', _arrange);
    _search.addEventListener('input', _filter);

    // With the data of one year only, its order would change nothing.
    if (new Set(Data.COUNTRY_DATA.map(({ hdiYear }) => hdiYear)).size === 1) {
      _order.querySelectorAll('[value^="year"]').forEach(option => option.remove());
    }
    refreshTexts();
  }

  function refreshTexts() {
    const lang = I18n.getLang();
    for (const row of _rows.values()) {
      const { iso3, hdi, hdiYear, incomeGroup, incomeYear } = row.country;
      row.name = Data.getCountryLabel(iso3, lang);
      row.el.querySelector('.cb-name').textContent = row.name;

      const [hdiChip, incomeChip] = row.el.querySelectorAll('.cb-meta-chip');
      hdiChip.textContent = `${I18n.t('hdi_abbr')} ${hdi.toFixed(3)}`;
      hdiChip.title = hdiYear ?? '';
      hdiChip.style.setProperty('--chip', Colors.hdi(hdi));
      incomeChip.classList.toggle('hidden', !incomeGroup);
      if (incomeGroup) {
        incomeChip.textContent = I18n.t(`income_abbr_${incomeGroup}`);
        incomeChip.title = I18n.t(`income_group_${incomeGroup}`) + (incomeYear ? ` (${incomeYear})` : '');
        incomeChip.style.setProperty('--chip', Colors.income(incomeGroup));
      }
    }
    _arrange();
    _filter();
  }

  /** Show the selection of the page after a change made in the list or out of it. */
  function refresh() {
    for (const [iso3, { checkbox }] of _rows) checkbox.checked = _selected.has(iso3);
    if (!_hasToMove) _arrange();
  }

  // The selected countries first, and each group in the chosen order.
  function _arrange() {
    const collator = new Intl.Collator(I18n.getLang());
    const byName = (a, b) => collator.compare(a.name, b.name);
    const compare = {
      'name-asc':  byName,
      'name-desc': (a, b) => byName(b, a),
      'hdi-asc':   (a, b) => a.country.hdi - b.country.hdi || byName(a, b),
      'hdi-desc':  (a, b) => b.country.hdi - a.country.hdi || byName(a, b),
      'year-asc':  (a, b) => a.country.hdiYear - b.country.hdiYear || byName(a, b),
      'year-desc': (a, b) => b.country.hdiYear - a.country.hdiYear || byName(a, b),
    }[_order.value];
    const rows = [..._rows.values()].sort(compare);
    const first = rows.filter(row => _selected.has(row.country.iso3));
    const rest = rows.filter(row => !_selected.has(row.country.iso3));
    [...first, ...rest].forEach((row, i) => { row.position.textContent = i + 1; });

    const focused = document.activeElement;
    _hasToMove = false;
    _list.replaceChildren(
      ...first.map(row => row.el),
      ...(first.length && rest.length ? [_divider] : []),
      ...rest.map(row => row.el),
    );
    if (_list.contains(focused)) focused.focus({ preventScroll: true });
  }

  // By the name on the page, the English one, or the code.
  function _filter() {
    const text = Data.normalize(_search.value);
    let shown = 0;
    for (const { country, name, el } of _rows.values()) {
      const matches = [name, country.country, country.iso3].some(key => Data.normalize(key).includes(text));
      el.classList.toggle('hidden', !matches);
      if (matches) shown += 1;
    }
    _divider.classList.toggle('hidden', text !== '');
    document.getElementById('list-empty').classList.toggle('hidden', shown > 0);
  }

  return { init, refresh, refreshTexts };
})();
