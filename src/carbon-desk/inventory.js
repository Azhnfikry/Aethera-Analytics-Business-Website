// The GHG inventory (Scope 1 and 2) built from the records - shared by the Excel workbook and the PDF report,
// so both always show the same numbers. Layout follows the PARC Subang Jaya GHG workbook and inventory report.
import { CATEGORIES, GRID, GWP, factorOf, SOURCE_OF } from './factors.js';

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ORDER = ['diesel_stationary', 'diesel_vehicles', 'petrol_vehicles', 'lpg', 'fuel_oil', 'natural_gas', 'electricity'];

/** year: only that reporting year (report); omitted: every year found (workbook). */
export function buildInventory(state, year) {
  const co = state.company, region = co.region || 'peninsular';
  const used = state.records.filter(r => r.status !== 'excluded' && CATEGORIES[r.category] && CATEGORIES[r.category].scope && Number(r.quantity) > 0);
  const noMonth = used.filter(r => !/^\d{4}-\d{2}$/.test(r.period || ''));
  let dated = used.filter(r => /^\d{4}-\d{2}$/.test(r.period || ''));
  const otherYears = year ? dated.filter(r => r.period.slice(0, 4) !== String(year)) : [];
  if (year) dated = dated.filter(r => r.period.slice(0, 4) === String(year));
  const years = year ? [String(year)] : Array.from(new Set(dated.map(r => r.period.slice(0, 4)))).sort();
  if (!years.length) years.push(String(co.year || new Date().getFullYear()));

  const sources = ORDER.filter(c => dated.some(r => r.category === c)).map(c => {
    const cat = CATEGORIES[c], ef = factorOf(c, region);
    return { id: c, label: cat.label, unit: cat.unit, scope: cat.scope, ef, gas: cat.gas || null, efSource: SOURCE_OF(c, region),
      method: cat.gas ? 'Per gas (CO2, CH4, N2O) x AR5 GWP' : 'Combined CO2e factor (location-based)' };
  });
  // activity[year][monthIndex][sourceId] = quantity
  const activity = {};
  years.forEach(y => { activity[y] = MONTHS.map(() => ({})); });
  dated.forEach(r => {
    const y = r.period.slice(0, 4), m = Number(r.period.slice(5, 7)) - 1;
    if (!activity[y] || m < 0 || m > 11) return;
    activity[y][m][r.category] = (activity[y][m][r.category] || 0) + Number(r.quantity);
  });
  const perSource = {};   // perSource[year][id] = { qty, kg, co2, ch4e, n2oe, months, records, files:Set, readBy:Set }
  years.forEach(y => {
    perSource[y] = {};
    sources.forEach(s => {
      const qty = activity[y].reduce((a, m) => a + (m[s.id] || 0), 0);
      const kg = qty * s.ef;
      const recs = dated.filter(r => r.category === s.id && r.period.slice(0, 4) === y);
      perSource[y][s.id] = {
        qty, kg,
        co2: s.gas ? qty * s.gas.co2 : null, ch4e: s.gas ? qty * s.gas.ch4 * GWP.ch4 : null, n2oe: s.gas ? qty * s.gas.n2o * GWP.n2o : null,
        months: activity[y].filter(m => m[s.id]).length, records: recs.length,
        files: new Set(recs.map(r => r.fileId)), readBy: new Set(recs.map(r => r.readBy)),
        estimated: recs.filter(r => /estimated/i.test(r.note || '')).length,
        missingMonths: MONTHS.filter((_, i) => !activity[y][i][s.id])
      };
    });
  });
  const totals = {};
  years.forEach(y => {
    const s1 = sources.filter(s => s.scope === 1).reduce((a, s) => a + perSource[y][s.id].kg, 0);
    const s2 = sources.filter(s => s.scope === 2).reduce((a, s) => a + perSource[y][s.id].kg, 0);
    totals[y] = { s1, s2, total: s1 + s2 };
  });
  return {
    company: co, region, gridLabel: GRID[region].label, years, sources, activity, perSource, totals,
    toCheck: used.filter(r => r.status === 'review').length,
    noMonth: noMonth.length, otherYears: otherYears.length,
    excluded: state.records.filter(r => r.status === 'excluded').length,
    files: state.files.length
  };
}

/** Simple recommendations by source (same idea as the PARC report's section 8). */
export const RECOMMEND = {
  electricity: ['Cut electricity use: LED lighting, efficient chillers / motors / compressors, and switch-off routines. Consider rooftop solar (Solar ATAP).', 'Medium', 'Medium (1-3 yrs)'],
  diesel_stationary: ['Service generators and boilers; reduce genset run-hours; consider grid or solar with battery backup.', 'Medium', 'Short (<1 yr)'],
  diesel_vehicles: ['Plan routes and loads, train drivers, maintain the fleet; consider EV or hybrid replacements.', 'Medium', 'Medium (1-3 yrs)'],
  petrol_vehicles: ['Reduce trips, share vehicles, and replace with EVs at end of life.', 'Low', 'Medium (1-3 yrs)'],
  lpg: ['Check for leaks, use efficient burners, and consider electric cooking or process heat.', 'Low', 'Short (<1 yr)'],
  fuel_oil: ['Improve boiler/furnace efficiency and consider switching to natural gas or electric heat.', 'High', 'Medium (1-3 yrs)'],
  natural_gas: ['Recover waste heat, insulate, and tune burners; review process temperatures.', 'Medium', 'Medium (1-3 yrs)']
};
