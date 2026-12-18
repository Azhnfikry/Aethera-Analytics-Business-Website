// PDF bills read exactly like the PARC agent: PARC's BillParser.gs (copied unchanged from parc-agent /
// sustainability-data-agents engine) on the PDF's text from pdf.js 3.11.174 - fixed rules per biller, no AI.
// Recognised: TNB electricity, Air Selangor water, IWK sewerage, waste contractor records and waste logs.
// Anything it does not recognise (other billers, scans, photos) goes to the AI reader instead.
import * as pdfjsLib from 'pdfjs-dist/build/pdf.js';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.js?url';
import billParserSrc from './parc/BillParser.gs?raw';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
let parser = null;
const BillParser = () => {
  if (!parser) { new Function(billParserSrc)(); parser = window.BillParser; }   // BillParser.gs sets window.BillParser
  return parser;
};

// PARC data types -> SME Carbon Desk categories (quantity conversion where units differ)
const MAP = {
  ELECTRICITY: r => ({ category: 'electricity', quantity: r.quantity, unit: 'kWh' }),
  WATER: r => ({ category: 'water', quantity: r.quantity, unit: 'm3' }),
  SEWERAGE: r => ({ category: 'other', quantity: r.quantity, unit: 'm3', extra: 'Sewerage (IWK) - tracked, not counted.' }),
  WASTE_GENERAL: r => ({ category: 'waste', quantity: r.quantity === null ? null : r.unit === 'tonnes' ? r.quantity * 1000 : r.quantity, unit: 'kg' }),
  WASTE_RECYCLABLE: r => ({ category: 'waste', quantity: r.quantity, unit: 'kg', extra: 'Recyclable waste.' })
};
const VENDOR = { TNB_ELECTRICITY: 'Tenaga Nasional Berhad', WATER_AIR_SELANGOR: 'Air Selangor', SEWERAGE_IWK: 'Indah Water Konsortium' };

/** null when PARC's rules do not recognise the PDF (scanned, or another biller); else record drafts. */
export async function readPdfWithParcRules(file) {
  const result = await BillParser().parsePdf(pdfjsLib, new Uint8Array(await file.arrayBuffer()));
  if (!result.has_text || result.doc_type === 'UNKNOWN') return null;
  return (result.rows || [result]).map(row => {
    const m = (MAP[row.data_type] || (r => ({ category: 'other', quantity: r.quantity, unit: r.unit || '' })))(row);
    const failed = (row.checks || []).filter(c => !c.ok).map(c => 'Bill check failed: ' + c.name + ' (' + c.detail + ').');
    const missing = (row.missing_fields || []).length ? 'Could not read: ' + row.missing_fields.join(', ') + '.' : '';
    return {
      category: m.category, quantity: m.quantity ?? null, unit: m.unit, amount_rm: row.amount_rm ?? null,
      date: row.bill_date || '', period: String(row.period_end || row.period_start || '').slice(0, 7),
      vendor: VENDOR[row.doc_type] || (row.doc_type === 'WASTE_CONTRACTOR' || row.doc_type === 'WASTE_LOG' ? 'Waste contractor' : ''),
      account: row.account_no || '', reference: row.invoice_no || '', confidence: Number(row.confidence) || 0,
      note: ['PARC rules: ' + row.doc_type + (row.period_start ? ' ' + row.period_start + ' to ' + row.period_end : '') + '.', m.extra, missing].concat(failed).filter(Boolean).join(' ')
    };
  });
}
