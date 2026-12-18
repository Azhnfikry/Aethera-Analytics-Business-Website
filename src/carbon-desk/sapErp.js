// SAP exports read exactly like the Sustainability Data Agents ERP lane: ErpParser.gs (copied unchanged)
// recognises SAP FI utility postings, SAP PO, SAP DO and the commuting survey by their column headers and
// classifies each line into a scope. The SME Carbon Desk keeps Scope 1 and Scope 2 lines only; CO2e is then
// worked out with the desk's own factors (Energy Commission grid factor, IPCC fuels) so every source is consistent.
import JSZip from 'jszip';
import src from './parc/ErpParser.gs?raw';

let lib = null;
const load = () => lib || (lib = new Function(src + '\nreturn { ErpParser: ErpParser, defaults: ERP_FACTOR_DEFAULTS };')());

const CATEGORY = [
  [/electricity/i, 'electricity'],
  [/natural gas/i, 'natural_gas'],
  [/fuel oil/i, 'fuel_oil'],
  [/diesel/i, 'diesel_stationary']
];

/** null when the file is not a recognised SAP export; else { label, items, skipped }. */
export async function readSapExport(file, year) {
  if (!/\.xlsx$/i.test(file.name)) return null;
  const { ErpParser, defaults } = load();
  const zip = await JSZip.loadAsync(file), files = {};
  await Promise.all(Object.values(zip.files).filter(e => !e.dir && /\.(xml|rels)$/.test(e.name)).map(async e => { files[e.name] = await e.async('string'); }));
  const tbl = ErpParser.table(ErpParser.xlsxRows(files));
  if (!ErpParser.detect(tbl.headers)) return null;
  const res = ErpParser.classify(tbl, Object.fromEntries(defaults.map(r => [r[0], r[1]])), { year: Number(year) || new Date().getFullYear() });
  const keep = res.records.filter(r => r.scope === 'Scope 1' || r.scope === 'Scope 2');
  const items = keep.map(r => {
    const cat = (CATEGORY.find(([re]) => re.test(r.ghg_category)) || [null, 'other'])[1];
    const est = /est\./.test(r.unit);
    return {
      category: cat, quantity: Number(r.qty) || null, unit: String(r.unit).replace(' (est.)', ''), amount_rm: Number(r.spend_myr) || null,
      date: r.date, period: r.reporting_month, vendor: r.vendor, account: r.cost_centre || r.plant || '', reference: r.doc_ref,
      confidence: est ? 0.8 : 0.95,
      note: res.label + ': ' + r.ghg_category + ' - ' + r.description + (est ? ' (quantity estimated from RM spend by the ERP rules)' : '') + '.'
    };
  });
  return { label: res.label, items, skipped: res.records.length - keep.length };
}
