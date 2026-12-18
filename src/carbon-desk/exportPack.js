// Audit pack: one zip with the receipts sorted into Scope / Category / Month folders, the Excel register
// workbook (every record points to its evidence file) and the PDF inventory report.
import JSZip from 'jszip';
import { CATEGORIES, kgCO2e } from './factors.js';
import { getFile } from './db.js';

const safe = s => String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const ext = name => (String(name).match(/\.[a-z0-9]{1,5}$/i) || [''])[0].toLowerCase();

/** Path of a file inside the pack: Receipts/<scope folder>/<YYYY-MM>/<YYYY-MM> - <vendor> - <file id><ext>. */
export function evidencePath(file, rec) {
  const c = CATEGORIES[rec ? rec.category : 'other'] || CATEGORIES.other;
  if (file.kind === 'erp') return 'Receipts/ERP exports/' + file.id + ' - ' + safe(file.name.replace(/\.[^.]+$/, '')) + ext(file.name);
  const month = (rec && rec.period) || 'Unknown month';
  return 'Receipts/' + c.folder + '/' + month + '/' + [month, safe(rec && rec.vendor) || 'Unknown vendor', file.id].join(' - ') + ext(file.name);
}

export function summarise(state) {
  const rows = state.records.filter(r => r.status !== 'excluded');
  const kg = rows.map(r => kgCO2e(r, state.company.region));
  const s1 = rows.reduce((a, r, i) => a + (CATEGORIES[r.category].scope === 1 ? kg[i] : 0), 0);
  const s2 = rows.reduce((a, r, i) => a + (CATEGORIES[r.category].scope === 2 ? kg[i] : 0), 0);
  const byCat = {};
  rows.forEach((r, i) => { const b = byCat[r.category] = byCat[r.category] || { qty: 0, kg: 0, n: 0 }; b.qty += Number(r.quantity) || 0; b.kg += kg[i]; b.n++; });
  return { s1, s2, total: s1 + s2, byCat, counted: rows.length, review: state.records.filter(r => r.status === 'review').length };
}

export async function buildPack(state) {
  const zip = new JSZip();
  const co = state.company, root = 'Aethera ESG Pack - ' + (safe(co.name) || 'Company') + ' - ' + co.year + '/';
  const pathOf = {};
  // each file goes to the folder of its first record (a file with several records stays in one place)
  for (const f of state.files) {
    const rec = state.records.find(r => r.fileId === f.id);
    pathOf[f.id] = evidencePath(f, rec);
    const blob = await getFile(f.id);
    if (blob) zip.file(root + pathOf[f.id], blob);
  }
  const [{ buildWorkbook }, { buildReportPdf }] = await Promise.all([import('./workbook.js'), import('./pdfReport.js')]);
  const xlsxName = 'GHG Calculation Workbook - ' + (safe(co.name) || 'Company') + '.xlsx';
  zip.file(root + xlsxName, await buildWorkbook(state, pathOf));
  const report = await buildReportPdf(state);
  zip.file(root + report.fileName, report.blob);
  const { buildEsgReportPdf } = await import('./esgReport.js');
  const esgReport = await buildEsgReportPdf(state);
  zip.file(root + esgReport.fileName, esgReport.blob);
  let qName = '';
  if (state.questionnaire) {   // the buyer's questionnaire, answered, with the evidence paths of this pack
    const [{ fillQuestionnaire, proposeAnswers }, { computeEsg }] = await Promise.all([import('./questionnaire.js'), import('./esg.js')]);
    const src = await getFile('questionnaire');
    if (src) {
      const q = state.questionnaire;
      const answers = proposeAnswers(q.parsed, computeEsg(state), state.library || {}, q.aiMap || {}, q.answers || []);
      qName = 'Questionnaire - ' + safe(q.name.replace(/\.xlsx?$/i, '')) + ' (answered).xlsx';
      zip.file(root + qName, await fillQuestionnaire(await src.arrayBuffer(), q.parsed, answers, pathOf));
    }
  }
  zip.file(root + 'README.txt', [
    'Aethera SME audit pack', '',
    xlsxName,
    '  Summary, Emissions by Source (with CO2 / CH4 / N2O), CO2e (Monthly), Activity Data (Monthly), Emission Factors -',
    '  all linked by formulas, so a change to a factor or quantity flows through. Records lists every figure with its',
    '  evidence file (click to open) and the SHA-256 of that file. Evidence files lists every uploaded file.', '',
    esgReport.fileName,
    '  ESG report on the 16 SEDG v2 Basic disclosures, with data quality tags, gaps and green financing.', '',
    report.fileName,
    '  GHG inventory report (Scope 1 and 2): results, methodology, data quality, recommendations, green financing.', '',
    ...(qName ? [qName, '  The buyer\'s questionnaire with our answers, data quality, source and evidence file for each answer.', ''] : []),
    'Receipts/',
    '  Original receipts, bills and ERP exports, sorted by scope, category and month.', '',
    'An auditor can open any row in the Records sheet and follow "Evidence file" to the original document.',
    'SHA-256 shows the file is the one that was uploaded.'
  ].join('\r\n'));
  return zip.generateAsync({ type: 'blob' });
}
