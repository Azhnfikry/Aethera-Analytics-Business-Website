/**
 * ErpParser.gs - reads ERP exports and classifies their rows into Scope 1 / 2 / 3 with CO2e.
 * A port of the rules in the separate ERP processor (ghg_scope_classifier_v2.py / ghg_prototype/app.py),
 * kept as plain functions with no Sheets, Drive or Gmail calls, so webtest/test_erp.js runs them locally.
 * Erp.gs does the file handling and writes the results to the ERP tabs.
 *
 * Four export types are recognised from their column headers:
 *   FI         SAP FI utility postings   (GL_ACCOUNT_TEXT + WRBTR)  spend -> estimated activity via a tariff
 *   PO         SAP purchase order items  (Material Group + Net Order Value)  quantity x factor
 *   DO         SAP delivery orders       (VBELN + LFIMG)  two rows each: Cat 11 sold steel, Cat 9 transport
 *   COMMUTING  employee commuting survey (Transport Mode + One-Way Distance (km))  Cat 7
 * Factors and tariffs come from the "ERP Factors" tab (seeded from ERP_FACTOR_DEFAULTS), keyed by name.
 * Deterministic: the same file and factors always give the same rows. Nothing is guessed - a row that
 * matches no rule is kept as "Unclassified" with 0 CO2e so the PIC can see it.
 */

// [key, value, unit, description, source] - seeded once into ERP Factors; edit the tab, not this list.
const ERP_FACTOR_DEFAULTS = [
  ['electricity_kwh', 0.585, 'kg CO2e / kWh', 'Electricity, Malaysian grid', 'IEA 2024 Malaysia'],
  ['nat_gas_mmbtu', 56.1, 'kg CO2e / MMBTU', 'Natural gas', 'IPCC AR6'],
  ['diesel_litre', 2.686, 'kg CO2e / litre', 'Diesel', 'DEFRA 2024'],
  ['fuel_oil_litre', 3.179, 'kg CO2e / litre', 'Fuel oil', 'DEFRA 2024'],
  ['water_litre', 0.000344, 'kg CO2e / litre', 'Water and wastewater treatment', 'IPCC AR6'],
  ['met_coke_t', 3960, 'kg CO2e / tonne', 'Metallurgical coke', 'IPCC AR6 / GHG Protocol'],
  ['iron_ore_t', 25, 'kg CO2e / tonne', 'Iron ore', 'World Steel 2023'],
  ['scrap_t', 1, 'kg CO2e / tonne', 'Steel scrap', 'World Steel 2023'],
  ['quicklime_t', 785, 'kg CO2e / tonne', 'Quicklime', 'IPCC AR6'],
  ['dolomite_t', 477, 'kg CO2e / tonne', 'Dolomite', 'IPCC AR6'],
  ['ferro_si_t', 4000, 'kg CO2e / tonne', 'Ferro silicon 75%', 'World Steel 2023'],
  ['ferro_mn_t', 1800, 'kg CO2e / tonne', 'High-carbon ferro manganese', 'World Steel 2023'],
  ['liq_oxy_m3', 0.26, 'kg CO2e / m3', 'Liquid oxygen', 'ERP processor default'],
  ['nitrogen_m3', 0.10, 'kg CO2e / m3', 'Nitrogen', 'ERP processor default'],
  ['steel_t', 1830, 'kg CO2e / tonne', 'Processing / use of sold steel products', 'World Steel average 2023'],
  ['transport_tkm', 0.096, 'kg CO2e / tonne-km', 'Road freight', 'DEFRA 2024'],
  ['car_km', 0.170, 'kg CO2e / km', 'Private car', 'DEFRA 2024'],
  ['motorcycle_km', 0.103, 'kg CO2e / km', 'Motorcycle', 'DEFRA 2024'],
  ['bus_pax_km', 0.089, 'kg CO2e / passenger-km', 'Factory bus', 'DEFRA 2024'],
  ['myr_per_kwh', 0.509, 'MYR / kWh', 'Tariff used to estimate kWh from electricity spend (FI)', 'ERP processor default'],
  ['myr_per_mmbtu', 21.0, 'MYR / MMBTU', 'Price used to estimate MMBTU from natural gas spend (FI)', 'ERP processor default'],
  ['myr_per_diesel_litre', 2.30, 'MYR / litre', 'Price used to estimate litres from diesel spend (FI)', 'ERP processor default'],
  ['myr_per_fuel_oil_litre', 2.80, 'MYR / litre', 'Price used to estimate litres from fuel oil spend (FI)', 'ERP processor default'],
  ['myr_per_water_litre', 0.003, 'MYR / litre', 'Price used to estimate litres from water spend (FI)', 'ERP processor default'],
  ['usd_to_myr', 4.47, 'MYR / USD', 'Exchange rate for purchase orders in USD', 'ERP processor default'],
  ['working_weeks', 48, 'weeks / year', 'Working weeks per year (commuting)', 'ERP processor default'],
  ['route_km_default', 200, 'km', 'Delivery distance when the route is not listed below', 'ERP processor default'],
  ['route_km_KUL', 50, 'km', 'Delivery route MY-KUL', 'ERP processor default'],
  ['route_km_PNG', 320, 'km', 'Delivery route MY-PNG', 'ERP processor default'],
  ['route_km_JHR', 360, 'km', 'Delivery route MY-JHR', 'ERP processor default'],
  ['route_km_PRK', 200, 'km', 'Delivery route MY-PRK', 'ERP processor default'],
  ['route_km_SGR', 40, 'km', 'Delivery route MY-SGR', 'ERP processor default'],
  ['route_km_SBH', 1500, 'km', 'Delivery route MY-SBH', 'ERP processor default'],
  ['route_km_SWK', 800, 'km', 'Delivery route MY-SWK', 'ERP processor default'],
  ['route_km_SLG', 90, 'km', 'Delivery route MY-SLG', 'ERP processor default']
];

const ERP_FACTOR_HEADERS = ['key', 'value', 'unit', 'description', 'source'];

// Columns of the ERP Data tab (one row per classified ERP line).
const ERP_DATA_HEADERS = ['erp_id', 'import_id', 'source_system', 'file_name', 'doc_ref', 'date', 'reporting_month',
  'plant', 'cost_centre', 'vendor', 'description', 'material', 'material_group', 'scope', 'ghg_category',
  'qty', 'unit', 'emission_factor', 'factor_unit', 'kg_co2e', 't_co2e', 'spend_myr', 'currency', 'route',
  'est_dist_km', 'row_key', 'imported_at'];

const ERP_KINDS = {
  FI: { label: 'SAP FI (utility postings)', needs: ['GL_ACCOUNT_TEXT', 'WRBTR'] },
  PO: { label: 'SAP PO (purchase orders)', needs: ['Material Group', 'Net Order Value'] },
  DO: { label: 'SAP DO (deliveries)', needs: ['VBELN', 'LFIMG'] },
  COMMUTING: { label: 'Employee commuting survey', needs: ['Transport Mode', 'One-Way Distance (km)'] }
};

var ErpParser = (function () {
  'use strict';

  // ---------- xlsx (a zip of XML files; Erp.gs unzips it, this reads the XML) ----------

  function decode(s) {
    return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(Number(n)); })
      .replace(/&#x([0-9a-f]+);/gi, function (m, n) { return String.fromCharCode(parseInt(n, 16)); })
      .replace(/&amp;/g, '&');
  }

  function texts(xml) {   // every <t> inside one string item, joined (rich text has several runs)
    var out = '', re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, m;
    while ((m = re.exec(xml))) out += m[1];
    return decode(out);
  }

  function colIndex(ref) {
    var letters = String(ref).replace(/[^A-Z]/gi, '').toUpperCase(), n = 0;
    for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n - 1;
  }

  /** The first worksheet's path inside the zip, from workbook.xml and its relationships. */
  function firstSheetPath(files) {
    var wb = files['xl/workbook.xml'] || '', rels = files['xl/_rels/workbook.xml.rels'] || '';
    var sheet = wb.match(/<sheet\b[^>]*\br:id="([^"]+)"/);
    if (sheet) {
      var rel = rels.match(new RegExp('<Relationship\\b[^>]*\\bId="' + sheet[1] + '"[^>]*>'));
      var target = rel && rel[0].match(/\bTarget="([^"]+)"/);
      if (target) {
        var t = target[1].replace(/^\//, '');
        var p = t.indexOf('xl/') === 0 ? t : 'xl/' + t;
        if (files[p]) return p;
      }
    }
    var names = Object.keys(files).filter(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(k); }).sort();
    return names[0] || '';
  }

  /**
   * files: {path inside the zip: XML text}. Returns rows (arrays) of the first worksheet: strings, numbers
   * or booleans; dates stay as Excel serial numbers (table() turns them into dates by column).
   */
  function xlsxRows(files) {
    var shared = [];
    var ss = files['xl/sharedStrings.xml'];
    if (ss) { var re = /<si>([\s\S]*?)<\/si>/g, m; while ((m = re.exec(ss))) shared.push(texts(m[1])); }
    var path = firstSheetPath(files);
    if (!path) throw new Error('No worksheet found in this Excel file');
    var xml = files[path], rows = [], rre = /<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g, rm;
    while ((rm = rre.exec(xml))) {
      var row = [], cre = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm;
      while ((cm = cre.exec(rm[1] || ''))) {
        var attrs = cm[1], body = cm[2] || '';
        var ref = (attrs.match(/\br="([A-Z]+)\d+"/) || [])[1];
        var type = (attrs.match(/\bt="([^"]+)"/) || [])[1] || 'n';
        var v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        var val = '';
        if (type === 's') val = v === undefined ? '' : (shared[Number(v)] || '');
        else if (type === 'inlineStr') val = texts(body);
        else if (type === 'str' || type === 'e') val = v === undefined ? '' : decode(v);
        else if (type === 'b') val = v === '1';
        else val = v === undefined || v === '' ? '' : Number(v);
        row[ref ? colIndex(ref) : row.length] = val;
      }
      for (var i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
      rows.push(row);
    }
    return rows;
  }

  // ---------- table helpers ----------

  var DATE_COLS = ['BUDAT', 'BLDAT', 'Doc. Date', 'Deliv. Date', 'LFDAT', 'ERDAT', 'AUGDT'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /** Excel serial day (1900 system) -> "YYYY-MM-DD". */
  function serialDate(n) {
    var d = new Date(Math.round((n - 25569) * 86400000));
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  /** Any date-like cell -> "YYYY-MM-DD" (or the text as given when it is not recognisable). */
  function dateText(v) {
    if (v === '' || v === null || v === undefined) return '';
    if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v) ? '' : v.getFullYear() + '-' + pad(v.getMonth() + 1) + '-' + pad(v.getDate());
    if (typeof v === 'number') return v > 20000 && v < 80000 ? serialDate(v) : String(v);
    var s = String(v).trim(), m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
    if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/))) return m[3] + '-' + pad(+m[2]) + '-' + pad(+m[1]);   // SAP dd.mm.yyyy
    return s;
  }

  /** Rows (first non-empty row = headers) -> {headers, rows: [{header: value}]}. Date columns become "YYYY-MM-DD". */
  function table(rows) {
    var start = 0;
    while (start < rows.length && !rows[start].some(function (c) { return String(c).trim() !== ''; })) start++;
    var headers = (rows[start] || []).map(function (h) { return String(h).trim(); });
    var out = [];
    for (var i = start + 1; i < rows.length; i++) {
      var r = rows[i];
      if (!r.some(function (c) { return String(c === null || c === undefined ? '' : c).trim() !== ''; })) continue;
      var o = {};
      headers.forEach(function (h, j) {
        if (!h) return;
        var v = r[j] === undefined || r[j] === null ? '' : r[j];
        o[h] = DATE_COLS.indexOf(h) > -1 ? dateText(v) : v;
      });
      out.push(o);
    }
    return { headers: headers, rows: out };
  }

  /** 'FI' | 'PO' | 'DO' | 'COMMUTING' | '' from the column headers. */
  function detect(headers) {
    var have = {};
    headers.forEach(function (h) { have[String(h).trim().toLowerCase()] = true; });
    var kinds = Object.keys(ERP_KINDS);
    for (var i = 0; i < kinds.length; i++) {
      if (ERP_KINDS[kinds[i]].needs.every(function (n) { return have[n.toLowerCase()]; })) return kinds[i];
    }
    return '';
  }

  // ---------- classification (same rules as the Python processor) ----------

  function num(v) { var n = typeof v === 'number' ? v : Number(String(v === null || v === undefined ? '' : v).replace(/,/g, '')); return isFinite(n) ? n : 0; }
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function round(n, d) { var p = Math.pow(10, d); return Math.round(n * p) / p; }
  function ym(date) { var m = String(date).match(/^(\d{4})-(\d{2})/); return m ? m[1] + '-' + m[2] : ''; }

  /** Factor lookup that fails loudly: a missing or non-numeric factor would silently give 0 CO2e. */
  function factorGetter(f) {
    return function (key) {
      var v = f[key];
      if (v === undefined || v === '' || v === null || !isFinite(Number(v))) throw new Error('ERP Factors: "' + key + '" is missing or not a number');
      return Number(v);
    };
  }

  function result(base, scope, category, qty, unit, ef, efUnit) {
    var kg = qty * ef;
    return Object.assign(base, {
      scope: scope, ghg_category: category, qty: qty, unit: unit,
      emission_factor: ef, factor_unit: efUnit || '', kg_co2e: round(kg, 2), t_co2e: round(kg / 1000, 4)
    });
  }

  function unclassified(base, category) {
    return Object.assign(base, { scope: 'Unclassified', ghg_category: category, emission_factor: '', factor_unit: '', kg_co2e: 0, t_co2e: 0 });
  }

  function fi(r, F) {
    var gl = str(r.GL_ACCOUNT_TEXT), amt = num(r.WRBTR), g = gl.toLowerCase();
    var date = dateText(r.BUDAT), month = ym(date);
    if (!month && num(r.GJAHR) && num(r.MONAT)) month = num(r.GJAHR) + '-' + pad(num(r.MONAT));
    var base = { source_system: 'SAP FI', doc_ref: str(r.BELNR), date: date, reporting_month: month,
      cost_centre: str(r.KOSTL), plant: str(r.WERKS), vendor: str(r.NAME1), description: gl,
      spend_myr: round(amt, 2), currency: str(r.WAERS) || 'MYR' };
    if (g.indexOf('electricity') > -1) return result(base, 'Scope 2', 'Purchased electricity - grid', round(amt / F('myr_per_kwh'), 2), 'kWh (est.)', F('electricity_kwh'), 'kg CO2e / kWh');
    if (g.indexOf('natural gas') > -1 || /\bngas\b/.test(g)) return result(base, 'Scope 1', 'Stationary combustion - natural gas', round(amt / F('myr_per_mmbtu'), 2), 'MMBTU (est.)', F('nat_gas_mmbtu'), 'kg CO2e / MMBTU');
    if (g.indexOf('diesel') > -1) return result(base, 'Scope 1', 'Mobile / stationary combustion - diesel', round(amt / F('myr_per_diesel_litre'), 2), 'litres (est.)', F('diesel_litre'), 'kg CO2e / litre');
    if (g.indexOf('fuel oil') > -1) return result(base, 'Scope 1', 'Stationary combustion - fuel oil', round(amt / F('myr_per_fuel_oil_litre'), 2), 'litres (est.)', F('fuel_oil_litre'), 'kg CO2e / litre');
    if (g.indexOf('water') > -1) return result(base, 'Scope 3 Cat 5', 'Waste - water and wastewater treatment', round(amt / F('myr_per_water_litre'), 0), 'litres (est.)', F('water_litre'), 'kg CO2e / litre');
    return Object.assign(unclassified(base, 'Review required - GL account not matched'), { qty: '', unit: '' });
  }

  function po(r, F) {
    var mg = str(r['Material Group']), short = str(r['Short Text']).toUpperCase();
    var qty = num(r['PO Quantity']), val = num(r['Net Order Value']), curr = str(r.Currency) || 'MYR';
    var date = dateText(r['Doc. Date']);
    var base = { source_system: 'SAP PO', doc_ref: str(r['Purch.Doc.']) + ' / ' + str(r.Item), date: date, reporting_month: ym(date),
      plant: str(r.Plant), vendor: str(r['Vendor Name']), description: str(r['Short Text']), material: str(r.Material),
      material_group: mg, qty: qty, unit: str(r.OUn), spend_myr: round(curr === 'USD' ? val * F('usd_to_myr') : val, 2), currency: curr };
    var take = function (scope, cat, key, efUnit) { return result(base, scope, cat, qty, base.unit, F(key), efUnit); };
    switch (mg) {
      case 'ENERGY':
        if (short.indexOf('DIESEL') > -1) return take('Scope 1', 'Direct combustion - diesel (PO)', 'diesel_litre', 'kg CO2e / litre');
        if (short.indexOf('NGAS') > -1 || short.indexOf('NATURAL GAS') > -1) return take('Scope 1', 'Direct combustion - natural gas (PO)', 'nat_gas_mmbtu', 'kg CO2e / MMBTU');
        return unclassified(base, 'Energy purchase - review');
      case 'FUEL-RED': return take('Scope 1', 'Direct combustion - metallurgical coke', 'met_coke_t', 'kg CO2e / tonne');
      case 'RAW-IRON': return take('Scope 3 Cat 1', 'Purchased goods - iron ore', 'iron_ore_t', 'kg CO2e / tonne');
      case 'SCRAP': return take('Scope 3 Cat 1', 'Purchased goods - steel scrap', 'scrap_t', 'kg CO2e / tonne');
      case 'FLUX': return take('Scope 3 Cat 1', 'Purchased goods - flux materials', short.indexOf('LIME') > -1 ? 'quicklime_t' : 'dolomite_t', 'kg CO2e / tonne');
      case 'ALLOY': return take('Scope 3 Cat 1', 'Purchased goods - ferroalloys', short.indexOf('FESI') > -1 || short.indexOf('SILICON') > -1 ? 'ferro_si_t' : 'ferro_mn_t', 'kg CO2e / tonne');
      case 'IND-GAS': return take('Scope 3 Cat 1', 'Purchased goods - industrial gases', short.indexOf('OXY') > -1 ? 'liq_oxy_m3' : 'nitrogen_m3', 'kg CO2e / m3');
      case 'PACK': return Object.assign(base, { scope: 'Scope 3 Cat 1', ghg_category: 'Purchased goods - packaging (no factor)', emission_factor: '', factor_unit: '', kg_co2e: 0, t_co2e: 0 });
      default: return unclassified(base, 'Review - material group ' + (mg || '(blank)'));
    }
  }

  function dlv(r, F, f) {
    var qty = num(r.LFIMG), route = str(r.ROUTE), code = route.replace(/^MY-/, '');
    var km = f['route_km_' + code] !== undefined && f['route_km_' + code] !== '' ? Number(f['route_km_' + code]) : F('route_km_default');
    var date = dateText(r.LFDAT);
    var base = function () {
      return { source_system: 'SAP DO', doc_ref: str(r.VBELN) + '/' + str(r.POSNR), date: date, reporting_month: ym(date),
        plant: str(r.WERKS), vendor: str(r.NAME1), description: str(r.ARKTX), material: str(r.MATNR),
        qty: qty, unit: str(r.VRKME), spend_myr: 0, currency: 'MYR', route: route, est_dist_km: km };
    };
    var a = result(base(), 'Scope 3 Cat 11', 'Processing / use of sold steel products', qty, str(r.VRKME), F('steel_t'), 'kg CO2e / tonne');
    var b = result(base(), 'Scope 3 Cat 9', 'Downstream transportation - outbound delivery', round(qty * km, 3), 'tonne-km', F('transport_tkm'), 'kg CO2e / tonne-km');
    return [a, b];
  }

  function commute(r, F, year) {
    var mode = str(r['Transport Mode']).toUpperCase();
    var days = r['Days/Week'] === '' || r['Days/Week'] === undefined ? 5 : num(r['Days/Week']);
    var dist = num(r['One-Way Distance (km)']), occ = num(r['Carpool Occupants']) || 1, wfh = num(r['WFH Days']);
    var km = round(Math.max(days - wfh, 0) * F('working_weeks') * dist * 2, 2), ef, cat;
    if (mode.indexOf('MOTORCYCLE') > -1) { ef = F('motorcycle_km'); cat = 'Employee commuting - motorcycle'; }
    else if (mode.indexOf('CARPOOL') > -1) { ef = F('car_km') / occ; cat = 'Employee commuting - carpool (' + occ + ' pax)'; }
    else if (mode.indexOf('BUS') > -1) { ef = F('bus_pax_km'); cat = 'Employee commuting - factory bus'; }
    else { ef = F('car_km'); cat = 'Employee commuting - private car'; }
    var base = { source_system: 'Employee commuting', doc_ref: str(r['Employee ID']), date: 'FY' + year, reporting_month: '',
      cost_centre: str(r.Department), vendor: str(r['Employee Type']),
      description: str(r['Transport Mode']) + ' - ' + dist + ' km one-way', spend_myr: 0, currency: 'MYR' };
    return result(base, 'Scope 3 Cat 7', cat, km, 'km / year', round(ef, 4), 'kg CO2e / km');
  }

  /**
   * Classifies every row of a table. factors: {key: value} from ERP Factors. opts.year: reporting year
   * for the commuting survey. Returns {kind, label, records}; kind '' means the file was not recognised.
   */
  function classify(tbl, factors, opts) {
    opts = opts || {};
    var kind = detect(tbl.headers);
    if (!kind) return { kind: '', label: '', records: [] };
    var F = factorGetter(factors), recs = [];
    tbl.rows.forEach(function (r) {
      if (kind === 'FI') recs.push(fi(r, F));
      else if (kind === 'PO') recs.push(po(r, F));
      else if (kind === 'DO') recs = recs.concat(dlv(r, F, factors));
      else recs.push(commute(r, F, opts.year || new Date().getFullYear()));
    });
    recs.forEach(function (x) { x.row_key = [x.source_system, x.doc_ref, x.scope, x.date].join('|'); });
    return { kind: kind, label: ERP_KINDS[kind].label, records: recs };
  }

  /** Scope totals and PO supplier ranking for the ERP Summary tab. records: ERP Data rows. */
  function summary(records) {
    var scopes = {}, total = 0, suppliers = {};
    records.forEach(function (r) {
      var s = str(r.scope) || 'Unclassified', t = num(r.t_co2e);
      scopes[s] = scopes[s] || { scope: s, t: 0, n: 0 };
      scopes[s].t += t; scopes[s].n++; total += t;
      if (str(r.source_system) === 'SAP PO' && str(r.vendor)) {
        var v = suppliers[str(r.vendor)] = suppliers[str(r.vendor)] || { vendor: str(r.vendor), spend: 0, t: 0, lines: 0, groups: {} };
        v.spend += num(r.spend_myr); v.t += t; v.lines++; if (str(r.material_group)) v.groups[str(r.material_group)] = true;
      }
    });
    var list = Object.keys(suppliers).map(function (k) { return suppliers[k]; }).sort(function (a, b) { return b.spend - a.spend; });
    var spendAll = list.reduce(function (s, v) { return s + v.spend; }, 0), cum = 0;
    list.forEach(function (v, i) {
      v.rank = i + 1; v.pct = spendAll ? v.spend / spendAll * 100 : 0;
      cum += v.pct; v.cum = cum;   // same rule as the ERP processor: by cumulative share of PO spend
      v.priority = cum <= 50 ? 'Priority 1 - engage now' : cum <= 80 ? 'Priority 2 - engage next' : 'Priority 3 - annual monitoring';
      v.groups = Object.keys(v.groups).sort().join(', ');
    });
    var order = function (s) { var m = s.match(/^Scope (\d)(?: Cat (\d+))?/); return m ? Number(m[1]) * 100 + Number(m[2] || 0) : 999; };
    return { total: total, scopes: Object.keys(scopes).map(function (k) { return scopes[k]; }).sort(function (a, b) { return order(a.scope) - order(b.scope); }), suppliers: list };
  }

  return { xlsxRows: xlsxRows, table: table, detect: detect, classify: classify, summary: summary, dateText: dateText };
})();
