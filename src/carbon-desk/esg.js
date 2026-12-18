// ESG data model for SMEs, built on SEDG v2 (Capital Markets Malaysia, July 2025), Basic tier, following the
// "SEDG Basic Data Source Map": every data point has a value, a unit, a quality tag (measured / estimated / declared)
// and the evidence it came from. Environmental figures come from the receipts, bills and ERP lines; HR, safety and
// governance come from the short ESG form. "Collect once, answer everywhere": the report and every questionnaire
// answer are taken from computeEsg().
import { CATEGORIES, GRID, GRID_SOURCE, FUEL_SOURCE, NCV_SOURCE, REFRIGERANTS, REFRIGERANT_SOURCE } from './factors.js';
import { buildInventory } from './inventory.js';

/** The ESG form (Manual Form sheet of the data map). Incident counts default to 0 as in the map. */
export const ESG_DEFAULTS = {
  ssm_no: '', products: '', sites: '', hq_location: '',
  employee_types: 'Permanent and contract staff, including foreign workers',
  male: '', female: '', age_u30: '', age_30_50: '', age_o50: '',
  below_min_wage: '0', min_wage_rate: '', training_hours: '', leavers: '', hs_trained: '', abc_trained: '',
  passports_kept: '', recruitment_fees: '',
  fatalities: '0', injuries: '0', child_labour: '0', child_labour_nature: '', forced_labour: '0', forced_labour_nature: '',
  directors: '', female_directors: '', code_of_conduct: '', anti_corruption: '', whistleblowing: '', health_safety: '', other_policies: '',
  audit_year: '', corruption: '0', corruption_nature: '', privacy_complaints: '',
  refrigerants: [], solar_generated_kwh: '', solar_exported_kwh: '', water_other_m3: '',
  waste_diverted_t: '', waste_disposed_t: '', sched_waste_t: '', waste_estimated: '', waste_method: '',
  materials: [], donations_rm: '', reductions: '', scope3: '', output_tonnes: '',
  submitter: '', submit_date: ''
};

const num = v => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const yes = v => v === 'yes' ? 'Yes' : v === 'no' ? 'No' : null;
const r = (x, d = 2) => x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d;
export const fmtNum = (x, d = 2) => x === null || x === undefined ? '' : Number(x).toLocaleString('en-MY', { maximumFractionDigits: d });

/** Report year: the company's reporting year, or the latest year with data. */
export function reportYear(state) {
  const want = String(state.company.year);
  const ys = state.records.filter(x => /^\d{4}-\d{2}$/.test(x.period || '') && x.status !== 'excluded').map(x => x.period.slice(0, 4));
  return !ys.length || ys.includes(want) ? want : ys.sort().pop();
}

/**
 * Validation messages for the form (from the data map's Validation column).
 * Each item is [field, English message, message template, values]: the report uses the message, the screen translates the template.
 */
export function checkForm(state) {
  const e = state.esg, total = num(state.company.employees), out = [];
  const add = (field, tpl, vars = {}) => out.push([field, tpl.replace(/\{(\w+)\}/g, (m, k) => String(vars[k])), tpl, vars]);
  if (total !== null && num(e.male) !== null && num(e.female) !== null && num(e.male) + num(e.female) !== total) add('male', 'Male + female ({sum}) should equal total employees ({total}).', { sum: num(e.male) + num(e.female), total });
  const ages = [e.age_u30, e.age_30_50, e.age_o50].map(num);
  if (total !== null && ages.every(a => a !== null) && ages.reduce((a, b) => a + b, 0) !== total) add('age_u30', 'Age bands add up to {sum}, not total employees ({total}).', { sum: ages.reduce((a, b) => a + b, 0), total });
  if (total !== null && num(e.below_min_wage) > total) add('below_min_wage', 'Employees below minimum wage cannot be more than total employees.');
  [['child_labour', 'Child labour: describe the nature of the incident(s).'], ['forced_labour', 'Forced labour: describe the nature of the incident(s).'], ['corruption', 'Corruption: describe the nature of the incident(s).']].forEach(([k, tpl]) => {
    if (num(e[k]) > 0 && !String(e[k + '_nature'] || '').trim()) add(k, tpl);
  });
  if (e.audit_year && !(/^\d{4}$/.test(e.audit_year) && Number(e.audit_year) <= new Date().getFullYear())) add('audit_year', 'Year of last audited accounts should be a 4-digit year, not in the future.');
  if (num(e.directors) !== null && num(e.directors) < 1) add('directors', 'A company has at least one director.');
  if (e.waste_estimated === 'yes' && !String(e.waste_method || '').trim()) add('waste_method', 'Waste figures are estimated: describe the method.');
  if (total === null) add('employees', 'Add total employees (Company section) - most social figures are shares of it.');
  return out;
}

/**
 * Every data point, keyed by id: { value, unit, text, quality, source, files, label }.
 * value is a number (or text) ready for a questionnaire; text is the formatted value for reports.
 */
export function computeEsg(state) {
  const year = reportYear(state);
  const co = state.company, e = Object.assign({}, ESG_DEFAULTS, state.esg || {});
  const inv = buildInventory(state, year);
  const P = inv.perSource[year] || {};
  const used = state.records.filter(x => x.status !== 'excluded' && /^\d{4}-\d{2}$/.test(x.period || '') && x.period.slice(0, 4) === year);
  const D = {};
  const put = (id, label, value, unit, quality, source, files, text) => {
    D[id] = { id, label, value: value === undefined ? null : value, unit, quality: value === null || value === undefined || value === '' ? null : quality, source: source || '', files: files || [],
      text: text !== undefined ? text : (value === null || value === undefined || value === '' ? '' : typeof value === 'number' ? (unit === 'year' ? String(value) : fmtNum(value) + (unit && !['%', 'count', 'year'].includes(unit) ? ' ' + unit : '')) : String(value)) };
  };
  const fromRecords = cat => {
    const rs = used.filter(x => x.category === cat && Number(x.quantity) > 0);
    if (!rs.length) return { qty: null, files: [], quality: null, n: 0 };
    const est = rs.some(x => /estimat/i.test(x.note || ''));
    return { qty: rs.reduce((a, x) => a + Number(x.quantity), 0), files: Array.from(new Set(rs.map(x => x.fileId))), quality: est ? 'estimated' : 'measured', n: rs.length };
  };
  const decl = (id, label, key, unit, source) => { const v = num(e[key]); put(id, label, v, unit, 'declared', source || 'ESG form'); };
  const share = (id, label, a, b, source) => put(id, label, a !== null && b ? a / b : null, '%', 'declared', source, [], a !== null && b ? (100 * a / b).toFixed(1) + '%' : '');

  // ---- profile ----
  put('org_name', 'Registered company name', co.name || null, '', 'declared', 'Company details');
  put('ssm_no', 'SSM registration number', e.ssm_no || null, '', 'declared', 'ESG form');
  put('products', 'Main products or services', e.products || co.sector || null, '', 'declared', 'ESG form');
  put('sites', 'Sites included', e.sites || null, '', 'declared', 'ESG form');
  put('hq_location', 'Headquarters location', e.hq_location || null, '', 'declared', 'ESG form');
  put('period', 'Reporting period', '1 January ' + year + ' to 31 December ' + year, '', 'declared', 'Company details');
  const total = num(co.employees);
  put('total_employees', 'Total employees at period end', total, 'persons', 'declared', 'Company details');
  put('employee_types', 'Employee types included', e.employee_types || null, '', 'declared', 'ESG form');

  // ---- E1 / E2: fuels and electricity, from the documents ----
  const FUELS = [['electricity_kwh', 'Purchased electricity consumed', 'electricity'], ['diesel_vehicles_l', 'Diesel used in company vehicles', 'diesel_vehicles'],
    ['diesel_stationary_l', 'Diesel used in generator sets or boilers', 'diesel_stationary'], ['petrol_l', 'Petrol used in company vehicles', 'petrol_vehicles'],
    ['lpg_kg', 'LPG used', 'lpg'], ['natural_gas_mmbtu', 'Natural gas used', 'natural_gas'], ['fuel_oil_l', 'Fuel oil used', 'fuel_oil']];
  FUELS.forEach(([id, label, cat]) => {
    const f = fromRecords(cat);
    put(id, label, f.qty === null ? (inv.files ? 0 : null) : r(f.qty, 2), CATEGORIES[cat].unit, f.qty === null ? 'declared' : f.quality,
      f.qty === null ? 'No ' + CATEGORIES[cat].label.toLowerCase() + ' documents uploaded for ' + year : f.n + ' record(s) from receipts, bills or ERP', f.files);
    D[id].category = cat;
  });
  const solarGen = num(e.solar_generated_kwh), solarExp = num(e.solar_exported_kwh) || 0;
  put('solar_self_kwh', 'Renewable electricity generated and used on site', solarGen === null ? null : Math.max(0, solarGen - solarExp), 'kWh', 'measured', 'Solar inverter export (generated minus exported)');

  // refrigerants: kg x GWP; Montreal Protocol gases (R22) shown separately
  const refr = (e.refrigerants || []).filter(x => num(x.kg) > 0);
  let refT = 0, refMontreal = 0, refUnknown = false;
  refr.forEach(x => { const g = REFRIGERANTS[x.gas] || REFRIGERANTS.unknown; if (!g.gwp) refUnknown = true; else if (g.montreal) refMontreal += num(x.kg) * g.gwp / 1000; else refT += num(x.kg) * g.gwp / 1000; });
  put('refrigerant', 'Refrigerant recharged (gas type and quantity)', refr.length ? refr.map(x => (x.gas === 'unknown' ? 'Unknown gas' : x.gas) + ', ' + fmtNum(num(x.kg)) + ' kg').join('; ') : (e.refrigerants_none ? 'None' : null),
    'kg', refr.some(x => x.estimated) ? 'estimated' : 'declared', 'HVAC service reports (ESG form)');
  D.refrigerant_t = { id: 'refrigerant_t', value: refT, montreal: refMontreal, unknown: refUnknown };

  const T = inv.totals[year] || { s1: 0, s2: 0, total: 0 };
  const anyFuel = FUELS.some(([id]) => D[id].quality && D[id].quality !== 'declared');
  const s1 = T.s1 / 1000 + refT;
  put('scope1_t', 'Total Scope 1 GHG emissions', anyFuel || refr.length ? r(s1, 3) : null, 'tCO2e', worst(FUELS.filter(([id]) => D[id].category !== 'electricity' && D[id].value > 0).map(([id]) => D[id]).concat(refr.length ? [D.refrigerant] : [])),
    'Fuels x IPCC 2006 factors' + (refr.length ? ' + refrigerants x AR5 GWP' : ''), Array.from(new Set(FUELS.filter(([, , c]) => c !== 'electricity').flatMap(([id]) => D[id].files))));
  put('scope2_t', 'Total Scope 2 GHG emissions (location-based)', D.electricity_kwh.quality && D.electricity_kwh.quality !== 'declared' ? r(T.s2 / 1000, 3) : null, 'tCO2e', D.electricity_kwh.quality,
    'Electricity kWh x ' + GRID[inv.region].kgPerKwh + ' kg CO2e/kWh (' + GRID[inv.region].label + ')', D.electricity_kwh.files);
  put('factor_sources', 'Emission factor sources used', 'Energy Commission Malaysia grid emission factor 2024 (' + GRID[inv.region].label + ', ' + GRID[inv.region].kgPerKwh + ' kg CO2e/kWh); IPCC 2006 fuel factors with AR5 GWPs' + (refr.length ? '; refrigerant GWPs from IPCC AR5' : ''), '', 'declared', GRID_SOURCE + '; ' + FUEL_SOURCE);
  put('reductions', 'GHG or energy reduction initiatives', e.reductions || null, '', 'declared', 'ESG form');
  const outT = num(e.output_tonnes);
  put('intensity', 'Scope 1 and 2 GHG intensity', D.scope1_t.value !== null && outT ? r(((D.scope1_t.value || 0) + (D.scope2_t.value || 0)) / outT, 4) : null, 'tCO2e per tonne', 'estimated', 'Scope 1 + 2 / tonnes of product sold');
  put('scope3', 'Scope 3 reporting', e.scope3 || null, '', 'declared', 'ESG form');

  // energy (E2.1), MWh and GJ by source
  const energy = FUELS.map(([id, , cat]) => ({ id, cat, label: CATEGORIES[cat].label, mwh: (D[id].value || 0) * (CATEGORIES[cat].mjPerUnit || 0) / 3600 }))
    .concat(D.solar_self_kwh.value ? [{ id: 'solar_self_kwh', cat: 'solar', label: 'Solar PV (self-consumed)', mwh: D.solar_self_kwh.value / 1000 }] : [])
    .filter(x => x.mwh > 0);
  const eTot = energy.reduce((a, x) => a + x.mwh, 0);
  put('energy_mwh', 'Total energy consumption', anyFuel ? r(eTot, 2) : null, 'MWh', worst(FUELS.filter(([id]) => D[id].value > 0).map(([id]) => D[id])), NCV_SOURCE, Array.from(new Set(FUELS.flatMap(([id]) => D[id].files))),
    anyFuel ? fmtNum(eTot) + ' MWh (' + fmtNum(eTot * 3.6) + ' GJ)' : '');
  D.energy_mwh.bySource = energy;

  // ---- E3 water ----
  const w = fromRecords('water');
  put('water_purchased_l', 'Purchased water withdrawn', w.qty === null ? (inv.files ? 0 : null) : r(w.qty * 1000, 0), 'litres', w.quality || 'declared', w.qty === null ? 'No water bills uploaded' : w.n + ' water bill(s), ' + fmtNum(w.qty) + ' m3 x 1,000', w.files,
    w.qty === null ? (inv.files ? '0 litres' : '') : fmtNum(w.qty * 1000, 0) + ' litres (' + fmtNum(w.qty) + ' m3)');
  const wo = num(e.water_other_m3);
  put('water_other_l', 'Groundwater, surface water or rainwater withdrawn', wo === null ? null : wo * 1000, 'litres', 'estimated', 'Flow meter or pump logs (ESG form)');
  put('water_total_l', 'Total water withdrawn', D.water_purchased_l.value === null && wo === null ? null : (D.water_purchased_l.value || 0) + (wo || 0) * 1000, 'litres', worst([D.water_purchased_l, D.water_other_l]), 'Purchased + other sources', w.files);

  // ---- E4 waste ----
  const wr = fromRecords('waste'), div = num(e.waste_diverted_t), dis = num(e.waste_disposed_t);
  const gen = div !== null || dis !== null ? (div || 0) + (dis || 0) : wr.qty !== null ? wr.qty / 1000 : null;
  const wq = e.waste_estimated === 'yes' ? 'estimated' : div !== null || dis !== null ? 'declared' : wr.quality;
  put('waste_generated_t', 'Total waste generated', r(gen, 3), 'tonnes', wq, div !== null || dis !== null ? 'Diverted + directed to disposal (ESG form)' : wr.n + ' waste record(s)', wr.files);
  put('waste_diverted_t', 'Waste diverted from disposal (recycled or reused)', div, 'tonnes', wq, 'Recycler weighing slips (ESG form)');
  put('waste_disposed_t', 'Waste directed to disposal (landfill or incineration)', dis, 'tonnes', wq, 'Contractor invoices (ESG form)');
  put('sched_waste_t', 'Scheduled (hazardous) waste generated', num(e.sched_waste_t), 'tonnes', 'measured', 'DOE e-SWIS consignment notes (ESG form)');
  put('waste_method', 'Waste figures estimated? Method', e.waste_estimated === 'yes' ? 'Yes. ' + (e.waste_method || '') : e.waste_estimated === 'no' ? 'No' : null, '', 'declared', 'ESG form');

  // ---- E5 materials ----
  const mats = (e.materials || []).filter(m => m.name && num(m.tonnes) > 0);
  const mT = mats.reduce((a, m) => a + num(m.tonnes), 0), mRec = mats.reduce((a, m) => a + (num(m.recycled_t) || 0), 0);
  put('materials', 'Key materials used (type and tonnes)', mats.length ? mats.map(m => m.name + ' ' + fmtNum(num(m.tonnes)) + ' t' + (num(m.recycled_t) ? ' (incl. ' + fmtNum(num(m.recycled_t)) + ' t recycled)' : '')).join('; ') : null, 'tonnes', 'measured', 'Purchase or inventory report (ESG form)');
  put('materials_t', 'Total materials used', mats.length ? r(mT, 3) : null, 'tonnes', 'measured', 'ESG form');
  share('recycled_share', 'Recycled input materials as a share of total', mats.length ? mRec : null, mT, 'ESG form');

  // ---- S: labour, people, safety, community ----
  const countWithNature = (id, label, key) => { const n = num(e[key]); put(id, label, n, 'count', 'declared', 'Management declaration', [], n === null ? '' : n === 0 ? '0' : n + ' - ' + (e[key + '_nature'] || 'nature not given')); };
  countWithNature('child_labour', 'Child labour incidents', 'child_labour');
  countWithNature('forced_labour', 'Forced labour incidents', 'forced_labour');
  put('passports_kept', 'Workers keep their own passports and identity documents', yes(e.passports_kept), 'yes/no', 'declared', 'Document custody policy');
  put('recruitment_fees', 'Any worker paid recruitment fees', yes(e.recruitment_fees), 'yes/no', 'declared', 'Recruitment agency contracts');
  decl('below_min_wage', 'Employees paid below minimum wage', 'below_min_wage', 'persons', 'Payroll report');
  share('min_wage_share', 'Employees paid at or above minimum wage', num(e.below_min_wage) === null || total === null ? null : total - num(e.below_min_wage), total, 'Payroll report');
  put('min_wage_rate', 'Minimum wage rate applied', num(e.min_wage_rate), 'RM/month', 'declared', 'Minimum Wages Order');
  decl('training_hours', 'Total training hours', 'training_hours', 'hours', 'Attendance records, HRD Corp claims');
  put('training_avg', 'Average training hours per employee', num(e.training_hours) !== null && total ? r(num(e.training_hours) / total, 1) : null, 'hours', 'declared', 'Total hours / total employees');
  decl('leavers', 'Employees who left during the period', 'leavers', 'persons', 'HR records');
  share('turnover', 'Employee turnover rate', num(e.leavers), total, 'HR records');
  decl('male', 'Male employees', 'male', 'persons', 'HR master list');
  decl('female', 'Female employees', 'female', 'persons', 'HR master list');
  share('female_share', 'Female employees as a share of total', num(e.female), total, 'HR master list');
  share('male_share', 'Male employees as a share of total', num(e.male), total, 'HR master list');
  decl('age_u30', 'Employees under 30', 'age_u30', 'persons', 'HR master list');
  decl('age_30_50', 'Employees aged 30 to 50', 'age_30_50', 'persons', 'HR master list');
  decl('age_o50', 'Employees over 50', 'age_o50', 'persons', 'HR master list');
  share('age_u30_share', 'Employees under 30 (share)', num(e.age_u30), total, 'HR master list');
  share('age_30_50_share', 'Employees aged 30-50 (share)', num(e.age_30_50), total, 'HR master list');
  share('age_o50_share', 'Employees over 50 (share)', num(e.age_o50), total, 'HR master list');
  share('female_directors_share', 'Female directors as a share of the board', num(e.female_directors), num(e.directors), 'Board list');
  decl('fatalities', 'Work-related fatalities', 'fatalities', 'count', 'Accident register');
  decl('injuries', 'Work-related injuries', 'injuries', 'count', 'Accident register, SOCSO claims');
  decl('hs_trained', 'Employees trained on health and safety', 'hs_trained', 'persons', 'Training records');
  share('hs_trained_share', 'Employees trained on health and safety (share)', num(e.hs_trained), total, 'Training records');
  const don = fromRecords('donation'), donForm = num(e.donations_rm);
  put('donations_rm', 'Community investment and donations', donForm !== null ? donForm : don.qty, 'MYR', donForm !== null ? 'declared' : don.quality,
    donForm !== null ? 'ESG form' : don.n ? don.n + ' donation line(s) from the GL / ERP export' : '', donForm !== null ? [] : don.files,
    donForm !== null || don.qty !== null ? 'RM ' + fmtNum(donForm !== null ? donForm : don.qty) : '');

  // ---- G: governance ----
  decl('directors', 'Number of directors', 'directors', 'persons', 'SSM company profile');
  const POL = [['code_of_conduct', 'Code of Conduct'], ['anti_corruption', 'Anti-Corruption Policy'], ['whistleblowing', 'Whistleblowing Policy'], ['health_safety', 'Health and Safety Policy']];
  POL.forEach(([k, l]) => put(k, 'Has a ' + l, yes(e[k]), 'yes/no', 'declared', 'Policy document'));
  const pols = POL.filter(([k]) => e[k] === 'yes').map(([, l]) => l).concat(String(e.other_policies || '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean));
  put('policies', 'List of company policies', POL.some(([k]) => e[k]) || e.other_policies ? (pols.join('; ') || 'None') : null, '', 'declared', 'Policy documents');
  put('audit_year', 'Year of last audited financial report', /^\d{4}$/.test(e.audit_year) ? Number(e.audit_year) : null, 'year', 'declared', 'Audited accounts', [], e.audit_year || '');
  countWithNature('corruption', 'Confirmed corruption incidents', 'corruption');
  decl('abc_trained', 'Employees trained on anti-bribery and anti-corruption', 'abc_trained', 'persons', 'Training records');
  decl('privacy_complaints', 'Substantiated customer privacy complaints', 'privacy_complaints', 'count', 'Complaints log');
  put('submitter', 'Name and position of person submitting', e.submitter || null, '', 'declared', 'ESG form');
  put('submit_date', 'Date submitted', e.submit_date || new Date().toISOString().slice(0, 10), '', 'declared', 'Today');
  return { year, data: D, inv, refrigerants: refr };
}

const QRANK = { measured: 0, declared: 1, estimated: 2 };
/** Worst quality of the inputs (SEDG: the result is only as good as its weakest input). */
function worst(items) {
  const q = items.map(i => i && i.quality).filter(Boolean);
  return q.length ? q.sort((a, b) => QRANK[b] - QRANK[a])[0] : null;
}

/** The 16 SEDG v2 Basic disclosures, each with its value, quality and completeness. */
export function sedgBasic(esg) {
  const D = esg.data, has = id => D[id] && D[id].value !== null && D[id].value !== '';
  const st = (ids, opt = []) => ids.every(has) ? 'complete' : ids.some(has) || opt.some(has) ? 'partial' : 'missing';
  const q = ids => worst(ids.map(i => D[i]));
  const ev = ids => Array.from(new Set(ids.flatMap(i => (D[i] && D[i].files) || [])));
  const rows = [
    ['E1.1', 'Environmental', 'Total Scope 1 GHG emissions', ['scope1_t'], () => D.scope1_t.text + (D.refrigerant_t.montreal ? ' (plus ' + fmtNum(D.refrigerant_t.montreal, 3) + ' tCO2e of R22 reported separately)' : '')],
    ['E1.2', 'Environmental', 'Total Scope 2 GHG emissions (location-based)', ['scope2_t'], () => D.scope2_t.text],
    ['E2.1', 'Environmental', 'Total energy consumption, by source', ['energy_mwh'], () => D.energy_mwh.text + (D.energy_mwh.bySource.length ? ': ' + D.energy_mwh.bySource.map(x => x.label + ' ' + fmtNum(x.mwh) + ' MWh').join('; ') : '')],
    ['E3.1', 'Environmental', 'Total water withdrawn, by source', ['water_purchased_l'], () => 'Purchased ' + D.water_purchased_l.text + (has('water_other_l') ? '; other sources ' + D.water_other_l.text : '')],
    ['E4.1', 'Environmental', 'Total waste generated, diverted from and directed to disposal', ['waste_generated_t', 'waste_diverted_t', 'waste_disposed_t'], () => [has('waste_generated_t') && 'Generated ' + D.waste_generated_t.text, has('waste_diverted_t') && 'diverted ' + D.waste_diverted_t.text, has('waste_disposed_t') && 'disposed ' + D.waste_disposed_t.text].filter(Boolean).join('; ')],
    ['E5.1', 'Environmental', 'Materials used for primary products and packaging', ['materials'], () => D.materials.text],
    ['S1.1', 'Social', 'Child and forced labour incidents', ['child_labour', 'forced_labour'], () => 'Child labour: ' + (D.child_labour.text || '-') + '; forced labour: ' + (D.forced_labour.text || '-')],
    ['S2.1', 'Social', 'Average training hours per employee', ['training_avg'], () => D.training_avg.text + (has('training_hours') ? ' (' + D.training_hours.text + ' in total)' : '')],
    ['S2.3', 'Social', 'Employees paid at or above minimum wage', ['min_wage_share'], () => D.min_wage_share.text],
    ['S3.1', 'Social', 'Employees by gender and age group', ['female_share', 'age_u30_share', 'age_30_50_share', 'age_o50_share'], () => [has('male_share') && 'Male ' + D.male_share.text, has('female_share') && 'female ' + D.female_share.text,
      has('age_u30_share') && 'under 30 ' + D.age_u30_share.text, has('age_30_50_share') && '30-50 ' + D.age_30_50_share.text, has('age_o50_share') && 'over 50 ' + D.age_o50_share.text].filter(Boolean).join('; ')],
    ['S4.1', 'Social', 'Work-related fatalities and injuries', ['fatalities', 'injuries'], () => 'Fatalities ' + (D.fatalities.text || '-') + '; injuries ' + (D.injuries.text || '-')],
    ['S5.1', 'Social', 'Community investment and donations', ['donations_rm'], () => D.donations_rm.text],
    ['G1.1', 'Governance', 'Number of directors', ['directors'], () => D.directors.text],
    ['G2.1', 'Governance', 'List of company policies', ['policies'], () => D.policies.text],
    ['G3.1', 'Governance', 'Year of last audited financial report', ['audit_year'], () => D.audit_year.text],
    ['G4.1', 'Governance', 'Confirmed corruption incidents', ['corruption'], () => D.corruption.text]
  ];
  return rows.map(([id, pillar, title, ids, text]) => {
    const status = st(ids);
    return { id, pillar, title, ids, status, quality: q(ids), text: status === 'missing' ? '' : text(), files: ev(ids), missing: ids.filter(i => !has(i)).map(i => D[i].label) };
  });
}

/** A questionnaire question -> data point id, by rules. Order matters: the more specific patterns come first. */
export const QUESTION_RULES = [
  ['org_name', /registered (company )?name|company name|name of (the )?company/i],
  ['ssm_no', /\bssm\b|registration (no|number)|company (reg|registration)/i],
  ['products', /main products|products or services|nature of business|business activit/i],
  ['sites', /sites? included|locations? included|premises included|facilities included/i],
  ['period', /reporting period|financial year|period covered/i],
  ['refrigerant', /refrigerant/i],
  ['intensity', /intensity/i],
  ['scope3', /scope 3/i],
  ['scope1_t', /scope 1(?! and 2)/i],
  ['scope2_t', /scope 2/i],
  ['factor_sources', /emission factor/i],
  ['reductions', /reduction initiative|initiatives? (to|in the period)|energy saving|reduce (ghg|emission|energy)/i],
  ['solar_self_kwh', /renewable|solar/i],
  ['diesel_stationary_l', /diesel.*(generator|genset|boiler|stationary|machine)/i],
  ['diesel_vehicles_l', /diesel/i],
  ['petrol_l', /petrol|gasoline|ron ?9/i],
  ['lpg_kg', /\blpg\b|liquefied petroleum/i],
  ['natural_gas_mmbtu', /natural gas|piped gas/i],
  ['fuel_oil_l', /fuel oil|bunker/i],
  ['electricity_kwh', /electricity/i],
  ['energy_mwh', /total energy|energy consumption/i],
  ['water_other_l', /groundwater|surface water|rainwater/i],
  ['water_purchased_l', /purchased water|municipal water|water withdrawn|water (use|consum)/i],
  ['sched_waste_t', /scheduled|hazardous/i],
  ['waste_method', /waste.*estimat|estimat.*waste/i],
  ['waste_diverted_t', /diverted|recycled or reused/i],
  ['waste_disposed_t', /directed to disposal|landfill|incinerat/i],
  ['waste_generated_t', /total waste|waste generated/i],
  ['recycled_share', /recycled input|recycled (content|material)/i],
  ['materials', /materials?/i],
  ['child_labour', /child labou?r/i],
  ['forced_labour', /forced labou?r/i],
  ['passports_kept', /passport|identity document/i],
  ['recruitment_fees', /recruitment fee/i],
  ['min_wage_share', /at or above (the )?minimum wage|above minimum wage/i],
  ['below_min_wage', /below (the )?(applicable )?minimum wage/i],
  ['training_avg', /average training/i],
  ['hs_trained_share', /(health and safety|h&s|safety).*(share|percent|%)/i],
  ['hs_trained', /trained on health and safety|health and safety training/i],
  ['abc_trained', /anti-?bribery|trained on .*corruption/i],
  ['training_hours', /training hours/i],
  ['turnover', /turnover/i],
  ['leavers', /left during|leavers|resigned/i],
  ['female_directors_share', /female directors|women on (the )?board|board.*(female|women)/i],
  ['female_share', /female.*(share|percent|%)|(share|percent|%).*female/i],
  ['female', /female employees|women employees|number of female/i],
  ['male', /male employees/i],
  ['age_u30', /under 30|below 30|less than 30/i],
  ['age_30_50', /30 (to|-|and) 50/i],
  ['age_o50', /over 50|above 50|more than 50/i],
  ['total_employees', /total (number of )?employees|headcount|number of employees/i],
  ['fatalities', /fatalit/i],
  ['injuries', /injur/i],
  ['donations_rm', /donation|community investment|charit/i],
  ['directors', /number of directors|board size/i],
  ['code_of_conduct', /code of conduct/i],
  ['anti_corruption', /anti-?corruption policy|anti-?bribery policy/i],
  ['whistleblowing', /whistle/i],
  ['health_safety', /health and safety policy|safety policy/i],
  ['policies', /policies/i],
  ['audit_year', /audited financial|last audit/i],
  ['corruption', /corruption incident|confirmed corruption|cases of corruption/i],
  ['privacy_complaints', /privacy|data loss|data breach/i],
  ['submitter', /name and position|person submitting|submitted by/i],
  ['submit_date', /date submitted|submission date/i]
];
export const matchQuestion = text => { const hit = QUESTION_RULES.find(([, re]) => re.test(String(text || ''))); return hit ? hit[0] : null; };

/** Data points a questionnaire can be mapped to (for the AI mapper and the manual pick list). */
export const FIELD_LIST = esg => Object.values(esg.data).filter(d => d.label).map(d => ({ id: d.id, label: d.label, unit: d.unit }));

export const QUALITY_NOTE = { measured: 'from metered or recorded documents', estimated: 'calculated with assumptions (method disclosed)', declared: 'management declaration' };
export { REFRIGERANTS, REFRIGERANT_SOURCE, NCV_SOURCE };
