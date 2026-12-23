/**
 * data.js — The countries, with their HDI and income group, and the names each one answers to.
 *
 * The files of data/ come from scripts/update_country_data.py.
 */
const Data = (() => {
  const HDI_DATA = [];
  const HDI_BY_ISO3 = {};
  const INCOME_DATA = [];
  const INCOME_BY_ISO3 = {};
  const COUNTRY_DATA = [];          // the ones that can be selected, sorted by name
  const COUNTRY_BY_ISO3 = {};       // { iso3, country, hdi, hdiYear, incomeGroup, incomeGroupLabel, incomeYear }
  const ALIAS_MAP = new Map();
  let _aliasesByIso3 = {};
  let _generatedAt = null;

  // Canonical income group order (low → high). Mirrors update_country_data.py.
  const INCOME_GROUP_ORDER = ['low', 'lower_middle', 'upper_middle', 'high'];

  function normalize(s) {
    return String(s ?? '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  }

  function _parseCsvLine(line) {
    const values = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        values.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    values.push(current);
    return values;
  }

  function _buildAliasMap() {
    const registerCountry = (iso3, country) => {
      if (!iso3) return;
      ALIAS_MAP.set(normalize(iso3), iso3);
      if (country) {
        ALIAS_MAP.set(normalize(country), iso3);
        ALIAS_MAP.set(normalize(country.replace(/\s*\(country\)\s*/i, '')), iso3);
        ALIAS_MAP.set(normalize(country.replace(/&/g, 'and')), iso3);
      }
    };

    for (const row of HDI_DATA) registerCountry(row.iso3, row.country);
    for (const row of INCOME_DATA) registerCountry(row.iso3, row.country);

    // country_aliases.json: ISO3 → [name, ISO2, other names...]
    for (const [iso3, aliases] of Object.entries(_aliasesByIso3)) {
      ALIAS_MAP.set(normalize(iso3), iso3);
      for (const alias of aliases) ALIAS_MAP.set(normalize(alias), iso3);
    }
  }

  function _candidateKeys(raw) {
    const original = String(raw ?? '').trim();
    if (!original) return [];

    const forms = new Set([original]);
    const articlePattern = '(el|la|los|las|the)';

    const leading = original.match(new RegExp(`^${articlePattern}\\s+(.+)$`, 'i'));
    if (leading) {
      const base = leading[2].trim();
      forms.add(base);
      forms.add(`${base} (${leading[1]})`);
      forms.add(`${base}, ${leading[1]}`);
    }

    const parenthetical = original.match(new RegExp(`^(.+?)\\s*\\(${articlePattern}\\)\\s*$`, 'i'));
    if (parenthetical) {
      const base = parenthetical[1].trim();
      const article = parenthetical[2].trim();
      forms.add(base);
      forms.add(`${article} ${base}`);
      forms.add(`${base}, ${article}`);
    }

    const commaArticle = original.match(new RegExp(`^(.+?),\\s*${articlePattern}\\s*$`, 'i'));
    if (commaArticle) {
      const base = commaArticle[1].trim();
      const article = commaArticle[2].trim();
      forms.add(base);
      forms.add(`${article} ${base}`);
      forms.add(`${base} (${article})`);
    }

    return Array.from(forms)
      .map(normalize)
      .filter(Boolean);
  }

  // The tool also works without these files: with fewer names, or without the date of the data.
  async function _loadJson(path) {
    try {
      const res = await fetch(path);
      return res.ok ? await res.json() : {};
    } catch {
      return {};
    }
  }

  async function _loadHdi() {
    const res = await fetch('data/hdi.csv');
    if (!res.ok) throw new Error('Unable to load data/hdi.csv');
    const raw = await res.text();
    const lines = raw.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) throw new Error('hdi.csv has no data rows');

    const header = _parseCsvLine(lines[0]).map(h => normalize(h));
    const idxCountry = header.indexOf('country');
    const idxIso = header.indexOf('isocode');
    const idxHdi = header.indexOf('humandevelopmentindex');
    const idxYear = header.indexOf('year');
    if (idxCountry < 0 || idxIso < 0 || idxHdi < 0) {
      throw new Error('hdi.csv missing required columns');
    }

    for (let i = 1; i < lines.length; i++) {
      const cells = _parseCsvLine(lines[i]);
      const country = (cells[idxCountry] ?? '').trim();
      const iso3 = (cells[idxIso] ?? '').trim().toUpperCase();
      const hdi = Number((cells[idxHdi] ?? '').trim());
      const year = idxYear >= 0 ? Number((cells[idxYear] ?? '').trim()) : NaN;
      if (!country || !iso3 || Number.isNaN(hdi)) continue;
      const row = { country, iso3, hdi, year: Number.isFinite(year) ? year : null };
      HDI_DATA.push(row);
      HDI_BY_ISO3[iso3] = row;
    }
    HDI_DATA.sort((a, b) => a.country.localeCompare(b.country));
  }

  async function _loadIncomeGroups() {
    let res;
    try {
      res = await fetch('data/income_groups.csv');
    } catch {
      return;
    }
    if (!res.ok) return;
    const raw = await res.text();
    const lines = raw.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return;

    const header = _parseCsvLine(lines[0]).map(h => normalize(h));
    const idxCountry = header.indexOf('country');
    const idxIso = header.indexOf('isocode');
    const idxGroup = header.indexOf('incomegroup');
    const idxLabel = header.indexOf('incomegrouplabel');
    const idxYear = header.indexOf('year');
    if (idxCountry < 0 || idxIso < 0 || idxGroup < 0) return;

    for (let i = 1; i < lines.length; i++) {
      const cells = _parseCsvLine(lines[i]);
      const country = (cells[idxCountry] ?? '').trim();
      const iso3 = (cells[idxIso] ?? '').trim().toUpperCase();
      const group = (cells[idxGroup] ?? '').trim();
      const label = idxLabel >= 0 ? (cells[idxLabel] ?? '').trim() : '';
      const year = idxYear >= 0 ? Number((cells[idxYear] ?? '').trim()) : NaN;
      if (!country || !iso3 || !group) continue;
      const row = {
        country,
        iso3,
        incomeGroup: group,
        incomeGroupLabel: label || group,
        year: Number.isFinite(year) ? year : null,
      };
      INCOME_DATA.push(row);
      INCOME_BY_ISO3[iso3] = row;
    }
    INCOME_DATA.sort((a, b) => a.country.localeCompare(b.country));
  }

  // Selectable universe = HDI countries (UNDP, ~193), enriched with
  // income-group data when available. Territories that only appear in the
  // World Bank income table (e.g. PRI, TWN, MAF) are intentionally excluded.
  function _buildCountryUnion() {
    for (const { iso3, country, hdi, year } of HDI_DATA) {
      const income = INCOME_BY_ISO3[iso3];
      const entry = {
        iso3,
        country,
        hdi,
        hdiYear: year,
        incomeGroup: income?.incomeGroup ?? null,
        incomeGroupLabel: income?.incomeGroupLabel ?? null,
        incomeYear: income?.year ?? null,
      };
      COUNTRY_BY_ISO3[iso3] = entry;
      COUNTRY_DATA.push(entry);
    }
  }

  async function init() {
    const [, , aliases, meta] = await Promise.all([
      _loadHdi(),
      _loadIncomeGroups(),
      _loadJson('data/country_aliases.json'),
      _loadJson('data/metadata.json'),
    ]);
    _aliasesByIso3 = aliases;
    _generatedAt = meta.generated_at_utc ?? null;
    _buildAliasMap();
    _buildCountryUnion();
  }

  /** ISO-3 code of a name or code, also of the start of a name if only one country has it ("Bosnia", not "United"). */
  function resolve(raw) {
    const keys = _candidateKeys(raw);

    for (const key of keys) {
      if (ALIAS_MAP.has(key)) return ALIAS_MAP.get(key);
    }

    for (const key of keys) {
      if (key.length < 5) continue;
      const found = new Set();
      for (const [alias, iso3] of ALIAS_MAP) {
        if (alias.startsWith(key)) found.add(iso3);
      }
      if (found.size === 1) return [...found][0];
    }
    return null;
  }

  function levenshtein(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    const dp = Array.from({ length: m + 1 }, (_, i) => Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost
        );
      }
    }
    return dp[m][n];
  }

  function suggest(raw, lang = 'en') {
    const key = normalize(raw);
    if (!key) return null;

    let bestIso = null;
    let bestDist = Number.POSITIVE_INFINITY;
    let bestAliasLength = 0;

    for (const [alias, iso3] of ALIAS_MAP.entries()) {
      if (alias.length < 4) continue;
      const dist = levenshtein(key, alias);
      const maxLen = Math.max(key.length, alias.length);
      const threshold = Math.max(1, Math.floor(maxLen * 0.34));
      if (dist > threshold) continue;

      if (dist < bestDist || (dist === bestDist && alias.length > bestAliasLength)) {
        bestDist = dist;
        bestIso = iso3;
        bestAliasLength = alias.length;
      }
    }

    if (!bestIso) return null;
    return getCountryLabel(bestIso, lang);
  }

  /** When the data were taken from their source, and the last year of each indicator. */
  function getMeta() {
    const lastYear = rows => Math.max(...rows.map(row => row.year ?? 0));
    return { generatedAt: _generatedAt, hdiYear: lastYear(HDI_DATA), incomeYear: lastYear(INCOME_DATA) };
  }

  // Spanish names come from the browser's CLDR data (Intl.DisplayNames), keyed by the ISO-2 code. A
  // `country_name_<ISO3>` in the Spanish texts wins.
  let _regionNamesEs;
  function _spanishName(iso3, iso2) {
    const own = I18n.getCopy('es')[`country_name_${iso3}`];
    if (own) return own;
    try {
      _regionNamesEs ??= new Intl.DisplayNames(['es'], { type: 'region' });
      const name = _regionNamesEs.of(iso2);
      return name === iso2 ? null : name;
    } catch {
      return null;   // no ISO-2 code, or a browser without the names
    }
  }

  /**
   * Name of a country in a language. A territory without data has none of its own: `territory` ({ iso2, name }, from the
   * map) gives it.
   */
  function getCountryLabel(iso3, lang = 'en', territory = null) {
    const row = HDI_BY_ISO3[iso3] ?? INCOME_BY_ISO3[iso3];
    const english = row?.country ?? territory?.name ?? iso3;
    if (lang !== 'es') return english;
    const iso2 = _aliasesByIso3[iso3]?.find(name => /^[A-Z]{2}$/.test(name)) ?? territory?.iso2;
    return _spanishName(iso3, iso2) ?? english;
  }

  return {
    HDI_DATA,
    COUNTRY_DATA,
    COUNTRY_BY_ISO3,
    INCOME_GROUP_ORDER,
    normalize,
    init,
    resolve,
    suggest,
    getMeta,
    getCountryLabel,
  };
})();
