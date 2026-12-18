// Buyer ESG questionnaire (Excel): find the question and answer columns, match every question to a data point
// (rules first, the AI mapper only for wording the rules do not know, approved answers from earlier questionnaires),
// propose an answer from computeEsg(), and write the approved answers back into the buyer's own file.
import { matchQuestion, FIELD_LIST, fmtNum } from './esg.js';

const COLS = {
  qno: /^(q\.?\s*no|no\.?|#|ref|item|q)$|question no|q no/i,
  question: /question|indicator|requirement|item description|disclosure/i,
  answer: /answer|response|value|your data/i,
  unit: /^unit|uom/i,
  evidence: /evidence|supporting|attach/i,
  ref: /sedg|ref(erence)?\b|framework/i,
  tier: /tier|level/i,
  section: /section|category|topic|pillar/i
};
export const norm = s => String(s || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9%]+/g, ' ').trim();
const cellText = v => v === null || v === undefined ? '' : typeof v === 'object' ? (v.richText ? v.richText.map(t => t.text).join('') : v.text ?? (v.result !== undefined ? String(v.result) : v.formula ? '' : String(v))) : String(v);

/** Reads the questionnaire -> { sheet, headRow, cols, items:[{ row, qno, section, question, unit, ref, tier, existing, formula }] } */
export async function parseQuestionnaire(buffer) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer);
  let best = null;
  wb.worksheets.forEach(ws => {
    for (let r = 1; r <= Math.min(ws.rowCount, 40); r++) {
      const vals = []; ws.getRow(r).eachCell({ includeEmpty: false }, (c, n) => { vals[n] = cellText(c.value).trim(); });
      const col = {};
      Object.entries(COLS).forEach(([k, re]) => { const i = vals.findIndex((h, n) => h && re.test(h) && !Object.values(col).includes(n) && h.length < 60); if (i > 0) col[k] = i; });
      if (col.question && col.answer && (!best || Object.keys(col).length > Object.keys(best.cols).length)) best = { sheet: ws.name, headRow: r, cols: col };
    }
  });
  if (!best) throw new Error('Could not find the "Question" and "Answer" columns in this file.');
  const ws = wb.getWorksheet(best.sheet), c = best.cols, items = [];
  for (let r = best.headRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r), get = k => c[k] ? cellText(row.getCell(c[k]).value).trim() : '';
    const question = get('question');
    if (!question || question.length < 4) continue;
    const av = row.getCell(c.answer).value;
    items.push({ row: r, qno: get('qno'), section: get('section'), question, unit: get('unit'), ref: get('ref'), tier: get('tier'),
      existing: cellText(av), formula: av && typeof av === 'object' && av.formula ? av.formula : '' });
  }
  return Object.assign(best, { items });
}

// ---- unit conversion between our unit and the buyer's ----
const U = s => String(s || '').toLowerCase().replace(/[³]/g, '3').replace(/\s+/g, '');
const CONV = {
  'litres>m3': 1 / 1000, 'm3>litres': 1000, 'tonnes>kg': 1000, 'kg>tonnes': 1 / 1000,
  'mwh>kwh': 1000, 'kwh>mwh': 1 / 1000, 'mwh>gj': 3.6, 'tco2e>kgco2e': 1000, 'kgco2e>tco2e': 1 / 1000
};
const canon = s => { const u = U(s); return /^l(itre|iter)?s?$/.test(u) ? 'litres' : /^m3|cubic/.test(u) ? 'm3' : /^t(onne|on)?s?$/.test(u) ? 'tonnes' : /^kgs?$/.test(u) ? 'kg' :
  /^kwh/.test(u) ? 'kwh' : /^mwh/.test(u) ? 'mwh' : /^gj/.test(u) ? 'gj' : /^tco2e/.test(u) ? 'tco2e' : /^kgco2e/.test(u) ? 'kgco2e' : /%|percent/.test(u) ? '%' : u; };

/** Proposed answer for one question from a data point. */
export function answerFor(item, d) {
  if (!d || d.value === null || d.value === undefined || d.value === '') return null;
  let value = d.value, note = '';
  if (['child_labour', 'forced_labour', 'corruption'].includes(d.id) && d.value > 0) value = d.text;
  if (typeof value === 'number') {
    const from = canon(d.unit), to = canon(item.unit);
    if (to && from && to !== from && CONV[from + '>' + to]) { value = value * CONV[from + '>' + to]; note = 'converted ' + d.unit + ' to ' + item.unit; }
    value = Math.round(value * 1e6) / 1e6;
  }
  return { value, display: typeof value === 'number' ? (d.unit === 'year' ? String(value) : canon(d.unit) === '%' ? (value * 100).toFixed(1) + '%' : fmtNum(value, 4)) : String(value), note };
}

/**
 * Matches every question and proposes answers. library: { normalisedQuestion: { answer, field } } of approved answers.
 * aiMap: { row: fieldId } from the AI mapper (optional).
 */
export function proposeAnswers(parsed, esg, library = {}, aiMap = {}, previous = []) {
  const prevByRow = Object.fromEntries(previous.map(p => [p.row, p]));
  return parsed.items.map(it => {
    const out = one(it);
    const prev = prevByRow[it.row];
    // an approval stays only while the answer is unchanged
    if (prev && prev.status === 'approved' && !prev.edited && out.status === 'filled' && String(out.answer) === String(prev.answer)) out.status = 'approved';
    if (prev && prev.picked && !prev.edited) out.picked = true;
    return out;
  });
  function one(it) {
    const prev = prevByRow[it.row];
    if (prev && prev.edited) return prev;   // the user's own wording wins
    const lib = library[norm(it.question)];
    let field = matchQuestion(it.question), by = 'rules';
    if (prev && prev.picked) { field = prev.field; by = 'you'; }
    if (!field && aiMap[it.row]) { field = aiMap[it.row]; by = 'AI'; }
    if (!field && lib && lib.field) { field = lib.field; by = 'library'; }
    const d = field && esg.data[field];
    const a = answerFor(it, d);
    const keepFormula = it.formula && /[A-Z]{1,3}\$?\d+/.test(it.formula);   // the buyer's own calculation from other answers
    const base = Object.assign({}, it, { field: field || null, by: field ? by : null, label: d ? d.label : '' });
    if (keepFormula) return Object.assign(base, { status: 'formula', answer: null, display: 'Calculated in the file (=' + it.formula + ')' + (a ? ' · ours: ' + a.display : ''), quality: d && d.quality, source: d ? d.source : '', files: d ? d.files : [] });
    if (a) return Object.assign(base, { status: 'filled', answer: a.value, display: a.display, conv: a.note, quality: d.quality, source: d.source, files: d.files });
    if (lib && lib.answer !== undefined && lib.answer !== '') return Object.assign(base, { status: 'filled', answer: lib.answer, display: String(lib.answer), by: 'library', quality: 'declared', source: 'Approved answer from an earlier questionnaire (' + (lib.at || '').slice(0, 10) + ')', files: [] });
    return Object.assign(base, { status: 'missing', answer: null, display: '', quality: null, source: field ? 'No data yet: ' + (d ? d.label : field) : 'Not matched to a data point', files: [] });
  }
}

/** Questions the rules could not place: sent to the AI mapper (question text only, never company data). */
export async function aiMapQuestions(parsed, esg) {
  const todo = parsed.items.filter(it => !matchQuestion(it.question));
  if (!todo.length) return {};
  const r = await fetch('/api/map', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questions: todo.map(it => ({ id: String(it.row), text: it.question.slice(0, 300), unit: it.unit.slice(0, 30) })), fields: FIELD_LIST(esg) }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'AI mapping failed');
  return data.map || {};
}

/** Writes the answers into the buyer's own workbook and adds Aethera columns (status, quality, source, evidence). */
export async function fillQuestionnaire(buffer, parsed, answers, pathOf = {}) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer);
  const ws = wb.getWorksheet(parsed.sheet);
  const last = Math.max(...Object.values(parsed.cols), ws.columnCount);
  const extra = ['Aethera status', 'Data quality', 'Source of the answer', 'Evidence files (in the audit pack)'];
  const hr = ws.getRow(parsed.headRow);
  extra.forEach((h, i) => {
    const c = hr.getCell(last + 1 + i); c.value = h;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
    c.alignment = { wrapText: true, vertical: 'middle' };
    ws.getColumn(last + 1 + i).width = [16, 14, 44, 50][i];
  });
  const FILL = { approved: 'FFD1FAE5', filled: 'FFFEF3C7', missing: 'FFFEE2E2', formula: null };
  answers.forEach(a => {
    const row = ws.getRow(a.row), cell = row.getCell(parsed.cols.answer);
    if (a.status !== 'formula' && a.answer !== null && a.answer !== undefined && a.answer !== '') {
      cell.value = a.answer;
      if (typeof a.answer === 'number' && /%/.test(a.unit || '') ) cell.numFmt = '0.0%';
      else if (typeof a.answer === 'number' && Math.abs(a.answer) >= 1000) cell.numFmt = '#,##0.##';
    } else if (a.status === 'missing') cell.value = null;
    if (FILL[a.status]) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[a.status] } };
    const files = (a.files || []).map(f => pathOf[f] ? f + ' (' + pathOf[f] + ')' : f).join('\n');
    [{ approved: 'Approved', filled: 'Drafted - not approved', missing: 'Needs input', formula: 'Calculated by the file' }[a.status] || a.status,
      a.quality || '', a.source || '', files].forEach((v, i) => { const c = row.getCell(last + 1 + i); c.value = v; c.alignment = { wrapText: true, vertical: 'top' }; });
  });
  return wb.xlsx.writeBuffer();
}
