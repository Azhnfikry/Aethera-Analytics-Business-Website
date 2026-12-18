// GHG Calculation Workbook (Scope 1 and 2), laid out like the PARC Subang Jaya workbook:
// Summary -> Emissions by Source -> CO2e (Monthly) -> Activity Data (Monthly) -> Emission Factors, plus Records and Evidence files.
// Totals are live Excel formulas (with cached results, so the numbers show before Excel recalculates).
import { CATEGORIES, GRID, GWP, GRID_SOURCE, FUEL_SOURCE, kgCO2e } from './factors.js';
import { buildInventory, MONTHS } from './inventory.js';
import { computeEsg, sedgBasic } from './esg.js';
import { matchProgrammes } from './Finance.jsx';
import { PROGRAMMES_CHECKED } from './financing.ts';

const GREEN = 'FF065F46', GREEN_2 = 'FF047857', MINT = 'FFD1FAE5', BAND = 'FFF0FDF4', GREY = 'FFE5E7EB', INK = 'FF171717', MUTED = 'FF6B7280';
const ALL = ['diesel_stationary', 'diesel_vehicles', 'petrol_vehicles', 'lpg', 'fuel_oil', 'natural_gas', 'electricity'];
const FONT = 'Calibri';
const col = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }; // 0 -> A
const r2 = (x, d = 6) => Math.round(x * 10 ** d) / 10 ** d;
const thin = { style: 'thin', color: { argb: GREY } };
const BOX = { top: thin, bottom: thin, left: thin, right: thin };

function title(ws, text, sub) {
  ws.getCell('A1').value = text;
  ws.getCell('A1').font = { name: FONT, size: 16, bold: true, color: { argb: GREEN } };
  ws.getRow(1).height = 24;
  (sub || []).forEach((s, i) => { const c = ws.getCell('A' + (2 + i)); c.value = s; c.font = { name: FONT, size: 10, italic: true, color: { argb: MUTED } }; });
}
function header(row, from, to) {
  for (let c = from; c <= to; c++) {
    const cell = row.getCell(c);
    cell.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = BOX;
  }
}
function subHeader(row, from, to) {
  for (let c = from; c <= to; c++) {
    const cell = row.getCell(c);
    cell.font = { name: FONT, size: 9, bold: true, color: { argb: GREEN } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MINT } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = BOX;
  }
}
function body(row, from, to, band, fmt) {
  for (let c = from; c <= to; c++) {
    const cell = row.getCell(c);
    cell.font = Object.assign({ name: FONT, size: 10, color: { argb: INK } }, cell.font && cell.font.bold ? { bold: true } : {});
    if (band) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND } };
    cell.border = BOX;
    if (fmt && fmt[c]) cell.numFmt = fmt[c];
  }
}
function total(row, from, to, fmt) {
  for (let c = from; c <= to; c++) {
    const cell = row.getCell(c);
    cell.font = { name: FONT, size: 10, bold: true, color: { argb: GREEN } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MINT } };
    cell.border = { top: { style: 'medium', color: { argb: GREEN_2 } }, bottom: thin, left: thin, right: thin };
    if (fmt && fmt[c]) cell.numFmt = fmt[c];
  }
}
const F = (formula, result) => ({ formula, result });
const N2 = '#,##0.00', N3 = '#,##0.000', N0 = '#,##0', N4 = '0.0000', PCT = '0.0%';

/** Returns an ArrayBuffer with the .xlsx. pathOf: fileId -> path inside the audit pack. */
export async function buildWorkbook(state, pathOf) {
  const ExcelJS = (await import('exceljs')).default;
  const inv = buildInventory(state);
  const co = state.company, region = inv.region;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Aethera SME Carbon Desk'; wb.created = new Date();
  wb.calcProperties = { fullCalcOnLoad: true }; // Excel recalculates every formula when the file opens
  const src = inv.sources, years = inv.years;
  const today = new Date().toISOString().slice(0, 10);
  // tabs in reading order; filled below in dependency order
  const su = wb.addWorksheet('Summary', { properties: { tabColor: { argb: GREEN } }, views: [{ showGridLines: false }] });
  const sd = wb.addWorksheet('SEDG Basic', { properties: { tabColor: { argb: GREEN } }, views: [{ state: 'frozen', ySplit: 4 }] });
  const dp = wb.addWorksheet('ESG Data Points', { properties: { tabColor: { argb: GREEN_2 } }, views: [{ state: 'frozen', ySplit: 4 }] });
  const es = wb.addWorksheet('Emissions by Source', { properties: { tabColor: { argb: GREEN } }, views: [{ state: 'frozen', xSplit: 3, ySplit: 5 }] });
  const cm = wb.addWorksheet('CO2e (Monthly)', { properties: { tabColor: { argb: GREEN_2 } }, views: [{ state: 'frozen', xSplit: 2, ySplit: 6 }] });
  const ad = wb.addWorksheet('Activity Data (Monthly)', { properties: { tabColor: { argb: GREEN_2 } }, views: [{ state: 'frozen', xSplit: 2, ySplit: 6 }] });
  const ef = wb.addWorksheet('Emission Factors', { properties: { tabColor: { argb: 'FF9CA3AF' } }, views: [{ state: 'frozen', ySplit: 7 }] });
  const rs = wb.addWorksheet('Records', { properties: { tabColor: { argb: 'FF9CA3AF' } }, views: [{ state: 'frozen', ySplit: 1 }] });
  const ev = wb.addWorksheet('Evidence files', { properties: { tabColor: { argb: 'FF9CA3AF' } }, views: [{ state: 'frozen', ySplit: 1 }] });

  // ---------- Emission Factors (built first: every other sheet refers to it) ----------
  
  title(ef, 'Emission Factors', ['Change a factor or GWP here and every sheet updates. kg per unit of activity.']);
  ef.getCell('A4').value = 'GWP CH4 (AR5)'; ef.getCell('B4').value = GWP.ch4;
  ef.getCell('A5').value = 'GWP N2O (AR5)'; ef.getCell('B5').value = GWP.n2o;
  ['A4', 'A5'].forEach(a => { ef.getCell(a).font = { name: FONT, bold: true, size: 10 }; });
  ['B4', 'B5'].forEach(a => { const c = ef.getCell(a); c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }; c.border = BOX; c.font = { name: FONT, bold: true }; });
  const efHead = ['Scope', 'Source', 'Activity unit', 'In this inventory', 'Method', 'CO2 (kg/unit)', 'CH4 (kg/unit)', 'N2O (kg/unit)', 'CO2e factor (kg/unit)', 'Factor source'];
  ef.getRow(7).values = efHead; header(ef.getRow(7), 1, efHead.length); ef.getRow(7).height = 30;
  const efRow = id => 8 + ALL.indexOf(id);
  const efVal = {};
  ALL.forEach((id, i) => {
    const c = CATEGORIES[id], r = ef.getRow(8 + i), isE = id === 'electricity';
    const val = isE ? GRID[region].kgPerKwh : c.kgPerUnit;
    efVal[id] = val;
    r.values = ['Scope ' + c.scope, c.label, c.unit, src.some(s => s.id === id) ? 'Yes' : 'No data',
      isE ? 'Grid factor, location-based' : 'Per gas x GWP',
      isE ? null : r2(c.gas.co2), isE ? null : r2(c.gas.ch4, 8), isE ? null : r2(c.gas.n2o, 8),
      isE ? val : F('F' + (8 + i) + '+G' + (8 + i) + '*$B$4+H' + (8 + i) + '*$B$5', r2(val)),
      isE ? GRID_SOURCE + ' - ' + GRID[region].label : FUEL_SOURCE];
    body(r, 1, efHead.length, i % 2 === 1, { 6: N4, 7: '0.000000', 8: '0.000000', 9: N4 });
    r.getCell(9).font = { name: FONT, bold: true, size: 10 };
  });
  ef.columns.forEach((c, i) => { c.width = [9, 32, 12, 14, 24, 13, 13, 13, 16, 70][i]; });

  // ---------- Activity Data (Monthly) ----------
  
  title(ad, 'Activity Data (Monthly)', ['Quantities read from the receipts, bills and ERP lines (see the Records sheet). Blank = no data for that month.']);
  const months = years.flatMap(y => MONTHS.map((m, i) => ({ y, i, m })));
  const first = 7, last = first + months.length - 1;
  ad.getRow(4).values = ['Year', 'Month'].concat(src.map(s => s.label));
  ad.getRow(5).values = ['', ''].concat(src.map(s => 'Scope ' + s.scope));
  ad.getRow(6).values = ['', ''].concat(src.map(s => s.unit));
  header(ad.getRow(4), 1, 2 + src.length); subHeader(ad.getRow(5), 1, 2 + src.length); subHeader(ad.getRow(6), 1, 2 + src.length);
  ad.getRow(4).height = 32;
  months.forEach((mo, k) => {
    const r = ad.getRow(first + k);
    r.values = [Number(mo.y), mo.m].concat(src.map(s => { const q = inv.activity[mo.y][mo.i][s.id]; return q ? r2(q, 3) : null; }));
    body(r, 1, 2 + src.length, k % 2 === 1, Object.fromEntries(src.map((_, j) => [3 + j, N2])));
    r.getCell(1).alignment = r.getCell(2).alignment = { horizontal: 'center' };
  });
  ad.columns.forEach((c, i) => { c.width = i < 2 ? 9 : 18; });

  // ---------- CO2e (Monthly) ----------
  
  title(cm, 'CO2e (Monthly)', ['t CO2e = activity x CO2e factor / 1000. Formulas refer to Activity Data (Monthly) and Emission Factors.']);
  const s1Col = 3 + src.length, s2Col = s1Col + 1, tCol = s1Col + 2, nCols = tCol;
  cm.getRow(4).values = ['Year', 'Month'].concat(src.map(s => s.label), ['Scope 1 total', 'Scope 2 total', 'Total']);
  cm.getRow(5).values = ['', ''].concat(src.map(s => 'Scope ' + s.scope), ['Scope 1', 'Scope 2', 'Scope 1 + 2']);
  cm.getRow(6).values = ['', ''].concat(src.map(() => 't CO2e'), ['t CO2e', 't CO2e', 't CO2e']);
  header(cm.getRow(4), 1, nCols); subHeader(cm.getRow(5), 1, nCols); subHeader(cm.getRow(6), 1, nCols); cm.getRow(4).height = 32;
  const monthT = {}; // monthT[y][i] = {s1, s2}
  months.forEach((mo, k) => {
    const rn = first + k, r = cm.getRow(rn);
    let s1 = 0, s2 = 0;
    const cells = src.map((s, j) => {
      const q = inv.activity[mo.y][mo.i][s.id] || 0, t = q * efVal[s.id] / 1000;
      if (s.scope === 1) s1 += t; else s2 += t;
      const a = "'Activity Data (Monthly)'!" + col(2 + j) + rn;
      return F('IF(' + a + '="","",' + a + "*'Emission Factors'!$I$" + efRow(s.id) + '/1000)', q ? r2(t) : '');
    });
    (monthT[mo.y] = monthT[mo.y] || [])[mo.i] = { s1, s2 };
    const sumOf = scope => {
      const cs = src.map((s, j) => s.scope === scope ? col(2 + j) + rn : null).filter(Boolean);
      return cs.length ? 'SUM(' + cs.join(',') + ')' : '0';
    };
    r.values = [Number(mo.y), mo.m].concat(cells, [F(sumOf(1), r2(s1)), F(sumOf(2), r2(s2)), F(col(s1Col - 1) + rn + '+' + col(s2Col - 1) + rn, r2(s1 + s2))]);
    body(r, 1, nCols, k % 2 === 1, Object.fromEntries(Array.from({ length: nCols - 2 }, (_, j) => [3 + j, N3])));
    [s1Col, s2Col, tCol].forEach(c => { r.getCell(c).font = { name: FONT, size: 10, bold: c === tCol }; });
    r.getCell(1).alignment = r.getCell(2).alignment = { horizontal: 'center' };
  });
  const cmTot = cm.getRow(last + 1);
  cmTot.values = ['Total', ''].concat(Array.from({ length: nCols - 2 }, (_, j) => {
    const L = col(2 + j); let res = 0;
    for (let k = first; k <= last; k++) { const v = cm.getRow(k).getCell(3 + j).value; res += Number(v && v.result) || 0; }
    return F('SUM(' + L + first + ':' + L + last + ')', r2(res));
  }));
  total(cmTot, 1, nCols, Object.fromEntries(Array.from({ length: nCols - 2 }, (_, j) => [3 + j, N3])));
  cm.columns.forEach((c, i) => { c.width = i < 2 ? 9 : 16; });

  // ---------- Emissions by Source (one block of columns per year) ----------
  
  title(es, 'Emissions by Source', ['Annual totals per source and gas. Activity sums the monthly sheet; gases use the per-gas factors in Emission Factors.',
    'Electricity uses a combined CO2e grid factor, so it is not split by gas.']);
  const BLOCK = 5, firstData = 6;
  es.getRow(5).values = ['Scope', 'Source', 'Unit'];
  years.forEach((y, b) => {
    const c0 = 4 + b * BLOCK;
    es.mergeCells(4, c0, 4, c0 + BLOCK - 1);
    es.getCell(4, c0).value = 'Reporting year ' + y;
    ['Activity', 'CO2e (t)', 'CO2 (t)', 'CH4 (t CO2e)', 'N2O (t CO2e)'].forEach((h, k) => { es.getCell(5, c0 + k).value = h; });
  });
  const esLast = 3 + years.length * BLOCK;
  header(es.getRow(4), 4, esLast); header(es.getRow(5), 1, esLast); es.getRow(5).height = 30;
  const yearRows = years.map(y => months.reduce((a, m, k) => (m.y === y ? (a[0] = a[0] || first + k, a[1] = first + k) : 0, a), []));
  src.forEach((s, i) => {
    const rn = firstData + i, r = es.getRow(rn), vals = ['Scope ' + s.scope, s.label, s.unit];
    years.forEach((y, b) => {
      const p = inv.perSource[y][s.id], [a, z] = yearRows[b], c0 = 4 + b * BLOCK, A = col(c0 - 1) + rn, efr = efRow(s.id);
      vals.push(F("SUM('Activity Data (Monthly)'!" + col(2 + i) + a + ':' + col(2 + i) + z + ')', r2(p.qty, 3)));
      vals.push(F(A + "*'Emission Factors'!$I$" + efr + '/1000', r2(p.kg / 1000)));
      if (s.gas) {
        vals.push(F(A + "*'Emission Factors'!$F$" + efr + '/1000', r2(p.co2 / 1000)));
        vals.push(F(A + "*'Emission Factors'!$G$" + efr + "*'Emission Factors'!$B$4/1000", r2(p.ch4e / 1000)));
        vals.push(F(A + "*'Emission Factors'!$H$" + efr + "*'Emission Factors'!$B$5/1000", r2(p.n2oe / 1000)));
      } else vals.push('n/a', 'n/a', 'n/a');
    });
    r.values = vals;
    const fmt = {}; years.forEach((_, b) => { const c0 = 4 + b * BLOCK; fmt[c0] = N2; for (let k = 1; k < BLOCK; k++) fmt[c0 + k] = N3; });
    body(r, 1, esLast, i % 2 === 1, fmt);
    years.forEach((_, b) => { const c = r.getCell(5 + b * BLOCK); c.font = { name: FONT, size: 10, bold: true }; for (let k = 2; k < BLOCK; k++) r.getCell(4 + b * BLOCK + k).alignment = { horizontal: 'right' }; });
  });
  const lastSrc = firstData + src.length - 1;
  const totRows = {};
  [['Scope 1 total', 1], ['Scope 2 total', 2], ['Total (Scope 1 + 2)', 0]].forEach(([label, scope], k) => {
    const rn = lastSrc + 1 + k, r = es.getRow(rn), vals = ['', label, ''];
    totRows[scope] = rn;
    years.forEach((y, b) => {
      const c0 = 4 + b * BLOCK;
      vals.push(null);
      for (let g = 1; g < BLOCK; g++) {
        const L = col(c0 - 1 + g);
        const res = src.filter(s => !scope || s.scope === scope).reduce((a, s) => {
          const p = inv.perSource[y][s.id]; return a + ([p.kg, p.co2, p.ch4e, p.n2oe][g - 1] || 0) / 1000;
        }, 0);
        const f = src.length ? (scope ? 'SUMIF($A$' + firstData + ':$A$' + lastSrc + ',"Scope ' + scope + '",' + L + firstData + ':' + L + lastSrc + ')'
          : 'SUM(' + L + firstData + ':' + L + lastSrc + ')') : '0';
        vals.push(F(f, r2(res)));
      }
    });
    r.values = vals;
    const fmt = {}; years.forEach((_, b) => { for (let g = 1; g < BLOCK; g++) fmt[4 + b * BLOCK + g] = N3; });
    total(r, 1, esLast, fmt);
  });
  es.columns.forEach((c, i) => { c.width = i === 1 ? 32 : i === 0 ? 9 : i === 2 ? 9 : 14; });

  // ---------- Summary (first tab) ----------
  
  wb.views = [{ activeTab: 0 }];
  title(su, 'GHG Calculation Workbook - ' + (co.name || 'Company'), [
    'Scope 1 (fuel) and Scope 2 (purchased electricity), GHG Protocol Corporate Standard, location-based Scope 2, IPCC AR5 GWPs.',
    'All figures are formulas linked to Emissions by Source -> CO2e (Monthly) -> Activity Data (Monthly) -> Emission Factors.']);
  const info = [['Organisation', co.name || ''], ['Sector', co.sector || ''], ['Grid region', GRID[region].label], ['Employees', Number(co.employees) || ''],
    ['Reporting year(s)', years.join(', ')], ['Prepared', today + ' with Aethera SME Carbon Desk'], ['Evidence files', state.files.length], ['Records', state.records.length]];
  info.forEach(([k, v], i) => {
    const r = su.getRow(5 + i); r.getCell(1).value = k; r.getCell(2).value = v;
    r.getCell(1).font = { name: FONT, bold: true, size: 10, color: { argb: MUTED } }; r.getCell(2).font = { name: FONT, size: 10 };
    r.getCell(2).alignment = { horizontal: 'left' };
  });
  const sh = 5 + info.length + 1;
  const sHead = ['Year', 'Scope 1 (t CO2e)', 'Scope 2 (t CO2e)', 'Total (t CO2e)', 'Scope 1 share', 'Scope 2 share', 't CO2e per employee'];
  su.getRow(sh).values = sHead; header(su.getRow(sh), 1, sHead.length); su.getRow(sh).height = 30;
  years.forEach((y, b) => {
    const rn = sh + 1 + b, r = su.getRow(rn), L = col(4 + b * BLOCK), T = inv.totals[y], emp = Number(co.employees) || 0;
    r.values = [Number(y),
      F("'Emissions by Source'!" + L + totRows[1], r2(T.s1 / 1000)), F("'Emissions by Source'!" + L + totRows[2], r2(T.s2 / 1000)),
      F("'Emissions by Source'!" + L + totRows[0], r2(T.total / 1000)),
      F('IF(D' + rn + '=0,0,B' + rn + '/D' + rn + ')', T.total ? T.s1 / T.total : 0), F('IF(D' + rn + '=0,0,C' + rn + '/D' + rn + ')', T.total ? T.s2 / T.total : 0),
      emp ? F('D' + rn + '/' + emp, r2(T.total / 1000 / emp)) : 'Add employees'];
    body(r, 1, sHead.length, b % 2 === 1, { 2: N2, 3: N2, 4: N2, 5: PCT, 6: PCT, 7: N2 });
    r.getCell(4).font = { name: FONT, size: 11, bold: true, color: { argb: GREEN } };
    r.getCell(1).alignment = { horizontal: 'center' };
  });
  let y0 = sh + years.length + 2;
  // sources table for the latest year
  // reporting year from the company details, else the year with the most emissions
  const ly = years.includes(String(co.year)) ? String(co.year) : years.slice().sort((a, b) => inv.totals[b].total - inv.totals[a].total)[0], lb = years.indexOf(ly);
  su.getCell('A' + y0).value = 'Emissions by source, ' + ly; su.getCell('A' + y0).font = { name: FONT, bold: true, size: 12, color: { argb: GREEN } };
  y0++;
  su.getRow(y0).values = ['Scope', 'Source', 'Activity', 'Unit', 't CO2e', 'Share of total']; header(su.getRow(y0), 1, 6);
  src.forEach((s, i) => {
    const rn = y0 + 1 + i, r = su.getRow(rn), p = inv.perSource[ly][s.id], T = inv.totals[ly].total;
    const ER = firstData + i, cA = col(3 + lb * BLOCK), cT = col(4 + lb * BLOCK);
    r.values = ['Scope ' + s.scope, s.label, F("'Emissions by Source'!" + cA + ER, r2(p.qty, 3)), s.unit, F("'Emissions by Source'!" + cT + ER, r2(p.kg / 1000)),
      F("IF('Emissions by Source'!" + cT + totRows[0] + "=0,0,E" + rn + "/'Emissions by Source'!" + cT + totRows[0] + ')', T ? p.kg / T : 0)];
    body(r, 1, 6, i % 2 === 1, { 3: N2, 5: N3, 6: PCT });
  });
  y0 += src.length + 3;
  // green financing
  const plans = (state.profile && state.profile.plans) || [];
  su.getCell('A' + y0).value = 'Green financing & tax incentives to explore'; su.getCell('A' + y0).font = { name: FONT, bold: true, size: 12, color: { argb: GREEN } };
  y0++;
  const shown = plans.length ? matchProgrammes(state.profile, region).filter(m => m.fit !== 'none') : [];
  if (!shown.length) {
    su.getCell('A' + y0).value = plans.length ? 'None of the tracked programmes match the answers given.' : 'Tick your planned projects under "Green financing" in the tool to see matching programmes.';
    su.getCell('A' + y0).font = { name: FONT, italic: true, size: 10, color: { argb: MUTED } }; y0++;
  } else {
    su.getRow(y0).values = ['Fit', 'Programme', 'Type', 'Agency', 'Why it may fit', 'Link']; header(su.getRow(y0), 1, 6);
    shown.forEach((m, i) => {
      const r = su.getRow(y0 + 1 + i), p = m.programme;
      r.values = [m.fit === 'explore' ? 'Worth exploring' : 'Check criteria', p.name, p.type, p.agency, m.reason, { text: p.urlLabel || p.url, hyperlink: p.url }];
      body(r, 1, 6, i % 2 === 1);
      r.getCell(1).font = { name: FONT, size: 10, bold: true, color: { argb: m.fit === 'explore' ? GREEN : 'FFB45309' } };
      r.getCell(6).font = { name: FONT, size: 10, underline: true, color: { argb: 'FF2563EB' } };
      r.alignment = { vertical: 'top', wrapText: true };
    });
    y0 += shown.length + 1;
    su.getCell('A' + y0).value = 'Programmes checked ' + PROGRAMMES_CHECKED + '. A starting point, not a decision on eligibility: confirm with the agency or a participating bank.';
    su.getCell('A' + y0).font = { name: FONT, italic: true, size: 9, color: { argb: MUTED } };
  }
  su.columns.forEach((c, i) => { c.width = [18, 34, 16, 26, 16, 16, 18][i]; });
  su.getColumn(5).width = 16;

  // ---------- Records (audit trail) ----------
  
  const head = ['Record ID', 'Status', 'Scope', 'Category', 'Month', 'Date', 'Vendor', 'Account / meter', 'Reference', 'Quantity', 'Unit',
    'Amount (RM)', 'Factor (kg CO2e/unit)', 'kg CO2e', 'Read by', 'Confidence', 'Evidence file', 'SHA-256 of file', 'Notes'];
  rs.getRow(1).values = head; header(rs.getRow(1), 1, head.length); rs.getRow(1).height = 30;
  const fileById = Object.fromEntries(state.files.map(f => [f.id, f]));
  state.records.forEach((r, i) => {
    const c = CATEGORIES[r.category] || CATEGORIES.other, f = fileById[r.fileId] || {};
    const k = r.status === 'excluded' ? 0 : kgCO2e(r, region);
    const factor = c.scope ? efVal[r.category] : null, p = pathOf[r.fileId] || '';
    const row = rs.getRow(2 + i);
    row.values = [r.id, r.status, c.scope ? 'Scope ' + c.scope : 'Not counted', c.label, r.period || '', r.date || '', r.vendor || '', r.account || '', r.reference || '',
      r.quantity === '' || r.quantity == null ? null : Number(r.quantity), r.unit || c.unit, r.amount_rm === '' || r.amount_rm == null ? null : Number(r.amount_rm),
      factor == null ? null : r2(factor, 4), r2(k, 2), r.readBy || '', r.confidence ?? '', p ? { text: p, hyperlink: encodeURI(p) } : '', f.hash || '', r.note || ''];
    body(row, 1, head.length, i % 2 === 1, { 10: N2, 12: N2, 13: N4, 14: N2 });
    if (p) row.getCell(17).font = { name: FONT, size: 10, underline: true, color: { argb: 'FF2563EB' } };
    const st = row.getCell(2);
    st.font = { name: FONT, size: 10, bold: true, color: { argb: r.status === 'review' ? 'FFB45309' : r.status === 'excluded' ? MUTED : GREEN } };
  });
  rs.autoFilter = { from: 'A1', to: col(head.length - 1) + '1' };
  rs.columns.forEach((c, i) => { c.width = [10, 11, 12, 28, 9, 11, 24, 16, 14, 11, 8, 12, 12, 11, 10, 10, 60, 22, 40][i]; });

  // ---------- Evidence files ----------
  
  ev.getRow(1).values = ['File ID', 'File name', 'Type', 'Uploaded', 'SHA-256', 'Path in this pack']; header(ev.getRow(1), 1, 6);
  state.files.forEach((f, i) => {
    const r = ev.getRow(2 + i), p = pathOf[f.id] || '';
    r.values = [f.id, f.name, f.kind, f.addedAt, f.hash, p ? { text: p, hyperlink: encodeURI(p) } : ''];
    body(r, 1, 6, i % 2 === 1);
    if (p) r.getCell(6).font = { name: FONT, size: 10, underline: true, color: { argb: 'FF2563EB' } };
  });
  ev.columns.forEach((c, i) => { c.width = [9, 40, 8, 22, 66, 70][i]; });

  // ---------- SEDG Basic + ESG data points ----------
  const esg = computeEsg(state), sedg = sedgBasic(esg);
  title(sd, 'SEDG v2 Basic Disclosures - ' + esg.year, ['The 16 Basic disclosures of the Simplified ESG Disclosure Guide v2 (Capital Markets Malaysia). Quality: measured / estimated / declared.']);
  const sdHead = ['Ref', 'Pillar', 'Disclosure', 'Value', 'Data quality', 'Status', 'Missing', 'Evidence files'];
  sd.getRow(4).values = sdHead; header(sd.getRow(4), 1, sdHead.length); sd.getRow(4).height = 22;
  sedg.forEach((d, i) => {
    const r = sd.getRow(5 + i);
    r.values = [d.id, d.pillar, d.title, d.text || '', d.quality || '', d.status === 'complete' ? 'Complete' : d.status === 'partial' ? 'Partial' : 'Missing', d.missing.join('; '), d.files.join(', ')];
    body(r, 1, sdHead.length, i % 2 === 1);
    r.alignment = { wrapText: true, vertical: 'top' };
    r.getCell(1).font = { name: FONT, bold: true, size: 10 };
    r.getCell(6).font = { name: FONT, bold: true, size: 10, color: { argb: d.status === 'complete' ? GREEN : d.status === 'partial' ? 'FFB45309' : 'FFB91C1C' } };
  });
  sd.columns.forEach((c, i) => { c.width = [7, 14, 40, 60, 12, 10, 36, 30][i]; });
  title(dp, 'ESG Data Points - ' + esg.year, ['Every data point used by the SEDG disclosures and questionnaire answers, with its source and evidence ("collect once, answer everywhere").']);
  const dpHead = ['Data point', 'ID', 'Value', 'Unit', 'Data quality', 'Source', 'Evidence files'];
  dp.getRow(4).values = dpHead; header(dp.getRow(4), 1, dpHead.length);
  Object.values(esg.data).filter(d => d.label).forEach((d, i) => {
    const r = dp.getRow(5 + i);
    r.values = [d.label, d.id, typeof d.value === 'number' ? d.value : d.text || '', d.unit || '', d.quality || (d.value === null ? 'missing' : ''), d.source, (d.files || []).join(', ')];
    body(r, 1, dpHead.length, i % 2 === 1, { 3: d.unit === '%' ? PCT : d.unit === 'year' ? '0' : '#,##0.###' });
    r.alignment = { wrapText: true, vertical: 'top' };
  });
  dp.columns.forEach((c, i) => { c.width = [44, 22, 30, 12, 12, 50, 30][i]; });

  [su, sd, dp, es, cm, ad, ef, rs, ev].forEach(w => { w.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 }; });
  return wb.xlsx.writeBuffer();
}
