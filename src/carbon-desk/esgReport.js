// ESG Report (PDF) on SEDG v2 Basic: the 16 Basic disclosures with value, data quality tag and evidence,
// environmental / social / governance detail, data gaps, green financing, methods and evidence index. No pictures.
import { CATEGORIES, GRID, GWP, GRID_SOURCE, FUEL_SOURCE } from './factors.js';
import { computeEsg, sedgBasic, checkForm, fmtNum, QUALITY_NOTE, REFRIGERANTS, REFRIGERANT_SOURCE, NCV_SOURCE } from './esg.js';
import { matchProgrammes } from './Finance.jsx';
import { PLAN_OPTIONS, PROGRAMMES_CHECKED } from './financing.ts';

const GREEN = [6, 95, 70], MINT = [209, 250, 229], BAND = [240, 253, 244], INK = [23, 23, 23], MUTED = [107, 114, 128], AMBER = [180, 83, 9], RED = [185, 28, 28];
const clean = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/…/g, '...').replace(/₂/g, '2').replace(/³/g, '3').replace(/[^\x00-\xFF]/g, '');
const STATUS_COLOR = { complete: GREEN, partial: AMBER, missing: RED };

export async function buildEsgReportPdf(state) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const esg = computeEsg(state), D = esg.data, year = esg.year, sedg = sedgBasic(esg);
  const co = state.company, name = clean(co.name) || 'Company', today = new Date().toISOString().slice(0, 10);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 18, CW = W - 2 * M;
  let y = 0; const toc = [];
  const font = (size, style = 'normal', color = INK) => { doc.setFont('helvetica', style); doc.setFontSize(size); doc.setTextColor(...color); };
  const page = () => { doc.addPage(); y = 24; };
  const ensure = h => { if (y + h > H - 20) page(); };
  const heading = (num, text, newPage) => {
    if (newPage) page(); else ensure(22);
    const sub = num.includes('.');
    toc.push({ num, text, page: doc.getNumberOfPages(), sub });
    if (sub) { font(11.5, 'bold', GREEN); doc.text(num + '  ' + text, M, y); y += 6.5; return; }
    font(16, 'bold', GREEN); doc.text(num + '  ' + text, M, y);
    doc.setDrawColor(...GREEN); doc.setLineWidth(0.6); doc.line(M, y + 2.2, M + CW, y + 2.2); y += 10;
  };
  const para = (text, o = {}) => {
    font(o.size || 10, o.style || 'normal', o.color || INK);
    const lh = (o.size || 10) * 0.45;
    doc.splitTextToSize(clean(text), CW).forEach(l => { ensure(lh); doc.text(l, M, y); y += lh; });
    y += o.after ?? 3;
  };
  const bullets = (items, o = {}) => items.forEach(it => {
    font(o.size || 10); const lines = doc.splitTextToSize(clean(it), CW - 6), lh = (o.size || 10) * 0.45;
    ensure(lh * lines.length); doc.setFillColor(...GREEN); doc.circle(M + 2, y - 1.2, 0.8, 'F');
    lines.forEach(l => { doc.text(l, M + 6, y); y += lh; }); y += 1.2;
  });
  const table = (head, body, opts = {}) => {
    autoTable(doc, Object.assign({
      startY: y, head: [head.map(clean)], body: body.map(r => r.map(c => c && typeof c === 'object' && 'content' in c ? Object.assign({}, c, { content: clean(c.content) }) : clean(c))),
      margin: { left: M, right: M, top: 24, bottom: 20 }, theme: 'grid', rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.8, textColor: INK, lineColor: [229, 231, 235], lineWidth: 0.2, valign: 'middle' },
      headStyles: { fillColor: GREEN, textColor: 255, fontStyle: 'bold' }, alternateRowStyles: { fillColor: BAND }
    }, opts));
    y = doc.lastAutoTable.finalY + 6;
  };
  const st = s => ({ content: s === 'complete' ? 'Complete' : s === 'partial' ? 'Partial' : 'Missing', styles: { fontStyle: 'bold', textColor: STATUS_COLOR[s] } });
  const v = id => (D[id] && D[id].text) || '-';
  const qOf = id => (D[id] && D[id].quality) || '-';
  const done = sedg.filter(d => d.status === 'complete').length;

  // ---------------- Cover ----------------
  doc.setFillColor(...GREEN); doc.rect(0, 0, W, 118, 'F');
  font(11, 'bold', [167, 243, 208]); doc.text('AETHERA SME ESG DESK', M, 30);
  font(30, 'bold', [255, 255, 255]); doc.text('ESG Report ' + year, M, 62);
  font(14, 'normal', [209, 250, 229]); doc.text('Simplified ESG Disclosure Guide (SEDG) v2  |  Basic', M, 77);
  font(20, 'bold', INK); doc.text(doc.splitTextToSize(name, CW), M, 142);
  [['Reporting period', clean(D.period.text)], ['Framework', 'SEDG v2 (Capital Markets Malaysia), Basic disclosures'], ['Disclosures complete', done + ' of 16'], ['Version', '1.0  |  ' + today]].forEach(([k, val], i) => {
    font(9, 'bold', MUTED); doc.text(k.toUpperCase(), M, 162 + i * 13); font(11, 'normal', INK); doc.text(val, M, 167.5 + i * 13);
  });
  const tiles = [['Scope 1 + 2', D.scope1_t.value !== null || D.scope2_t.value !== null ? fmtNum((D.scope1_t.value || 0) + (D.scope2_t.value || 0)) + ' tCO2e' : '-'],
    ['Energy', D.energy_mwh.value !== null ? fmtNum(D.energy_mwh.value) + ' MWh' : '-'], ['Water', D.water_total_l.value !== null ? fmtNum(D.water_total_l.value / 1000) + ' m3' : '-'],
    ['Employees', D.total_employees.value !== null ? String(D.total_employees.value) : '-']];
  tiles.forEach(([k, val], i) => {
    const x = M + i * (CW / 4);
    doc.setFillColor(...MINT); doc.roundedRect(x, 222, CW / 4 - 3, 26, 2, 2, 'F');
    font(8, 'bold', GREEN); doc.text(k.toUpperCase(), x + 4, 230); font(12.5, 'bold', GREEN); doc.text(clean(val), x + 4, 240);
  });
  font(8, 'normal', MUTED);
  doc.text('Self-declared report prepared from the company\'s own documents and declarations. Not externally assured.', M, 280);

  // ---------------- About & contents ----------------
  page();
  const contentsPage = doc.getNumberOfPages();
  font(16, 'bold', GREEN); doc.text('About this report', M, y); y += 6;
  table(['Item', 'Detail'], [['Organisation', name], ['SSM registration no.', v('ssm_no')], ['Products / services', v('products')], ['Sites included', v('sites')],
    ['Reporting period', v('period')], ['Employees at period end', v('total_employees') + (D.employee_types.value ? ' (' + D.employee_types.value + ')' : '')],
    ['Framework', 'SEDG v2 (Capital Markets Malaysia, July 2025) - Basic tier, 16 disclosures'],
    ['Data quality tags', 'measured = ' + QUALITY_NOTE.measured + '; estimated = ' + QUALITY_NOTE.estimated + '; declared = ' + QUALITY_NOTE.declared],
    ['Prepared with', 'Aethera SME ESG Desk (aethera-sme.vercel.app)'], ['Assurance', 'Not externally assured']], { columnStyles: { 0: { cellWidth: 48, fontStyle: 'bold' } } });
  font(16, 'bold', GREEN); doc.text('Contents', M, y + 3);
  const tocY = y + 11;

  // ---------------- 1 Summary of disclosures ----------------
  heading('1', 'SEDG Basic disclosures at a glance', true);
  para(done + ' of the 16 SEDG v2 Basic disclosures are complete' + (done < 16 ? '; the others are marked below with what is missing (see section 5).' : '.'));
  table(['Ref', 'Disclosure', 'Value ' + year, 'Quality', 'Status'], sedg.map(d => [d.id, d.title, d.text || '-', d.quality || '-', st(d.status)]),
    { columnStyles: { 0: { cellWidth: 12, fontStyle: 'bold' }, 1: { cellWidth: 48 }, 3: { cellWidth: 19 }, 4: { cellWidth: 18 } }, styles: { fontSize: 8, cellPadding: 1.6 } });

  // ---------------- 2 Environmental ----------------
  heading('2', 'Environmental', true);
  heading('2.1', 'GHG emissions (E1.1 Scope 1, E1.2 Scope 2)');
  const inv = esg.inv, P = inv.perSource[year] || {};
  const ghgRows = inv.sources.map(s => ['Scope ' + s.scope, s.label, fmtNum(P[s.id].qty) + ' ' + s.unit, fmtNum(P[s.id].kg / 1000, 3)]);
  esg.refrigerants.forEach(x => { const g = REFRIGERANTS[x.gas] || REFRIGERANTS.unknown; ghgRows.push([g.montreal ? 'Separate' : 'Scope 1', 'Refrigerant ' + x.gas + (g.gwp ? ' (GWP ' + g.gwp + ')' : ''), fmtNum(Number(x.kg)) + ' kg', g.gwp ? fmtNum(Number(x.kg) * g.gwp / 1000, 3) : 'not known']); });
  const tot = row => row.map(c => ({ content: c, styles: { fontStyle: 'bold', fillColor: MINT, textColor: GREEN } }));
  table(['Scope', 'Source', 'Activity', 'tCO2e'], ghgRows.concat([tot(['', 'Scope 1 total', '', v('scope1_t')]), tot(['', 'Scope 2 total (location-based)', '', v('scope2_t')])]),
    { columnStyles: { 0: { cellWidth: 20 }, 2: { halign: 'right' }, 3: { halign: 'right', cellWidth: 30 } } });
  if (D.refrigerant_t.montreal) para('R22 (HCFC-22) is a Montreal Protocol gas; its ' + fmtNum(D.refrigerant_t.montreal, 3) + ' tCO2e is reported separately and not included in Scope 1, as the GHG Protocol requires.', { size: 9, color: MUTED });
  if (D.intensity.value !== null) para('GHG intensity: ' + D.intensity.text + '.');
  para('Full calculation, per gas and per month, is in the GHG Inventory Report and the GHG Calculation Workbook.', { size: 9, color: MUTED });
  heading('2.2', 'Energy (E2.1)');
  table(['Source', 'MWh', 'GJ', 'Share'], D.energy_mwh.bySource.map(x => [x.label, fmtNum(x.mwh), fmtNum(x.mwh * 3.6), D.energy_mwh.value ? (100 * x.mwh / D.energy_mwh.value).toFixed(1) + '%' : '-'])
    .concat([tot(['Total', fmtNum(D.energy_mwh.value || 0), fmtNum((D.energy_mwh.value || 0) * 3.6), D.energy_mwh.value ? '100%' : '-'])]), { columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } } });
  heading('2.3', 'Water (E3.1)');
  table(['Source', 'Litres', 'Quality', 'Basis'], [['Purchased (utility)', D.water_purchased_l.value !== null ? fmtNum(D.water_purchased_l.value, 0) : '-', qOf('water_purchased_l'), D.water_purchased_l.source],
    ['Groundwater / surface / rainwater', D.water_other_l.value !== null ? fmtNum(D.water_other_l.value, 0) : '-', qOf('water_other_l'), D.water_other_l.source],
    tot(['Total', D.water_total_l.value !== null ? fmtNum(D.water_total_l.value, 0) : '-', '', ''])], { columnStyles: { 1: { halign: 'right' } } });
  heading('2.4', 'Waste (E4.1)');
  table(['Indicator', 'Tonnes', 'Quality'], [['Total waste generated', v('waste_generated_t'), qOf('waste_generated_t')], ['Diverted from disposal (recycled / reused)', v('waste_diverted_t'), qOf('waste_diverted_t')],
    ['Directed to disposal (landfill / incineration)', v('waste_disposed_t'), qOf('waste_disposed_t')], ['Scheduled (hazardous) waste', v('sched_waste_t'), qOf('sched_waste_t')]]);
  if (D.waste_method.value) para('Estimation: ' + D.waste_method.value, { size: 9 });
  heading('2.5', 'Materials (E5.1)');
  const mats = (state.esg && state.esg.materials || []).filter(m => m.name && Number(m.tonnes) > 0);
  if (mats.length) table(['Material', 'Tonnes', 'Of which recycled (t)'], mats.map(m => [m.name, fmtNum(Number(m.tonnes)), m.recycled_t ? fmtNum(Number(m.recycled_t)) : '-'])
    .concat([tot(['Total', v('materials_t'), D.recycled_share.text ? D.recycled_share.text + ' recycled' : ''])]), { columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } } });
  else para('Not yet provided. Add your top materials by spend in the ESG form.', { color: MUTED });
  if (D.reductions.value) { heading('2.6', 'Reduction initiatives'); para(D.reductions.value); }

  // ---------------- 3 Social ----------------
  heading('3', 'Social', true);
  const row = (ref, label, id) => [ref, label, v(id), qOf(id)];
  table(['Ref', 'Indicator', 'Value', 'Quality'], [
    row('S1.1', 'Child labour incidents', 'child_labour'), row('S1.1', 'Forced labour incidents', 'forced_labour'),
    row('S1.2', 'Workers keep their own passports', 'passports_kept'), row('S1.2', 'Any worker paid recruitment fees', 'recruitment_fees'),
    row('S2.1', 'Total training hours', 'training_hours'), row('S2.1', 'Average training hours per employee', 'training_avg'),
    row('S2.2', 'Employees who left / turnover', 'leavers'), row('S2.2', 'Turnover rate', 'turnover'),
    row('S2.3', 'Employees paid below minimum wage', 'below_min_wage'), row('S2.3', 'Employees paid at or above minimum wage', 'min_wage_share'),
    row('S2.3', 'Minimum wage rate applied', 'min_wage_rate'),
    row('S3.1', 'Male employees', 'male_share'), row('S3.1', 'Female employees', 'female_share'),
    row('S3.1', 'Under 30', 'age_u30_share'), row('S3.1', 'Aged 30 to 50', 'age_30_50_share'), row('S3.1', 'Over 50', 'age_o50_share'),
    row('S3.2', 'Female directors (share of board)', 'female_directors_share'),
    row('S4.1', 'Work-related fatalities', 'fatalities'), row('S4.1', 'Work-related injuries', 'injuries'),
    row('S4.2', 'Employees trained on health and safety', 'hs_trained_share'),
    row('S5.1', 'Community investment and donations', 'donations_rm')
  ], { columnStyles: { 0: { cellWidth: 14, fontStyle: 'bold' }, 2: { cellWidth: 55 }, 3: { cellWidth: 22 } } });
  para('Headcount basis: ' + (D.employee_types.value || 'not stated') + '. Shares are of ' + (D.total_employees.value || '-') + ' employees at period end.', { size: 9, color: MUTED });

  // ---------------- 4 Governance ----------------
  heading('4', 'Governance');
  table(['Ref', 'Indicator', 'Value', 'Quality'], [
    row('G1.1', 'Number of directors', 'directors'), row('G2.1', 'Company policies', 'policies'),
    row('G2.1', 'Anti-Corruption Policy (MACC Act s.17A)', 'anti_corruption'), row('G2.1', 'Whistleblowing Policy', 'whistleblowing'),
    row('G3.1', 'Year of last audited financial report', 'audit_year'), row('G4.1', 'Confirmed corruption incidents', 'corruption'),
    row('G4.2', 'Employees trained on anti-bribery', 'abc_trained'), row('G5.1', 'Substantiated customer privacy complaints', 'privacy_complaints')
  ], { columnStyles: { 0: { cellWidth: 14, fontStyle: 'bold' }, 2: { cellWidth: 65 }, 3: { cellWidth: 22 } } });

  // ---------------- 5 Data quality and gaps ----------------
  heading('5', 'Data quality, gaps and next steps', true);
  const gaps = sedg.filter(d => d.status !== 'complete');
  if (gaps.length) table(['Ref', 'Disclosure', 'Status', 'Missing'], gaps.map(d => [d.id, d.title, st(d.status), d.missing.join('; ')]), { columnStyles: { 0: { cellWidth: 12 }, 2: { cellWidth: 18 } } });
  else para('All 16 SEDG Basic disclosures are complete.');
  const est = Object.values(D).filter(d => d.quality === 'estimated' && d.value !== null && d.label);
  const notes = [];
  if (est.length) notes.push('Estimated figures (method disclosed): ' + est.map(d => d.label).join('; ') + '.');
  const toCheck = state.records.filter(r => r.status === 'review').length;
  if (toCheck) notes.push(toCheck + ' record(s) read from documents are still marked "Check" and are included as read.');
  checkForm(state).forEach(([, m]) => notes.push(m));
  notes.push('Electricity and fuel are counted in the month on the bill or receipt; billing periods that cross months are not pro-rated.');
  notes.push('Upload every month\'s bills and receipts, and keep HR and policy records for the year, so next year\'s report can be compared like for like.');
  bullets(notes);

  // ---------------- 6 Green financing ----------------
  heading('6', 'Green financing and tax incentives', true);
  const plans = (state.profile && state.profile.plans) || [];
  const shown = plans.length ? matchProgrammes(state.profile, co.region).filter(m => m.fit !== 'none') : [];
  if (!plans.length) para('No planned projects were selected. In the tool, open "Green financing" and tick the projects you plan to see the programmes that may support them.');
  else {
    para('Planned projects: ' + plans.map(p => (PLAN_OPTIONS.find(o => o.id === p) || { label: p }).label).join('; ') + '.');
    if (shown.length) {
      table(['Programme', 'Type', 'Agency', 'Fit'], shown.map(m => [m.programme.name, m.programme.type, m.programme.agency,
        { content: m.fit === 'explore' ? 'Worth exploring' : 'Check criteria', styles: { fontStyle: 'bold', textColor: m.fit === 'explore' ? GREEN : AMBER } }]), { columnStyles: { 3: { cellWidth: 28 } } });
      shown.forEach(m => {
        ensure(20); font(11, 'bold', GREEN); doc.text(clean(m.programme.name), M, y); y += 5;
        para(m.programme.summary + ' ' + m.reason, { size: 9.5, after: 1.5 }); bullets(m.programme.points, { size: 9 });
        font(9, 'normal', [37, 99, 235]); ensure(5); doc.textWithLink(clean(m.programme.urlLabel || m.programme.url), M + 6, y, { url: m.programme.url }); y += 7;
      });
    } else para('None of the tracked programmes match the answers given.');
    para('Programmes checked ' + PROGRAMMES_CHECKED + '. Schemes you may be eligible for - not financial advice and not a decision on eligibility. Confirm with the agency or a participating bank before applying.', { size: 8.5, color: MUTED });
  }

  // ---------------- Appendices ----------------
  heading('A', 'Appendix A - Methods and factors', true);
  table(['Item', 'Value', 'Source'], [
    ['Grid emission factor', GRID[co.region || 'peninsular'].kgPerKwh + ' kg CO2e/kWh (' + GRID[co.region || 'peninsular'].label + ')', GRID_SOURCE],
    ...['diesel_stationary', 'diesel_vehicles', 'petrol_vehicles', 'lpg', 'fuel_oil', 'natural_gas'].map(c => [CATEGORIES[c].label, fmtNum(CATEGORIES[c].kgPerUnit, 4) + ' kg CO2e/' + CATEGORIES[c].unit + '; ' + fmtNum(CATEGORIES[c].mjPerUnit, 2) + ' MJ/' + CATEGORIES[c].unit, FUEL_SOURCE]),
    ['GWP', 'CH4 ' + GWP.ch4 + ', N2O ' + GWP.n2o, 'IPCC AR5'],
    ['Refrigerant GWPs', Object.entries(REFRIGERANTS).filter(([, g]) => g.gwp).map(([k, g]) => k + ' ' + g.gwp).join(', '), REFRIGERANT_SOURCE],
    ['Energy', 'kWh x 3.6 = MJ; fuels by net calorific value', NCV_SOURCE],
    ['Water', 'm3 x 1,000 = litres', 'SEDG v2'],
    ['Shares (S2.3, S3.1, S4.2)', 'count / total employees at period end', 'SEDG v2']
  ], { styles: { fontSize: 7.5, cellPadding: 1.5 }, columnStyles: { 0: { cellWidth: 38, fontStyle: 'bold' }, 1: { cellWidth: 62 } } });
  heading('B', 'Appendix B - Evidence index');
  table(['File', 'Name', 'Records', 'SHA-256 (first 16)'], state.files.map(f => [f.id, f.name, state.records.filter(r => r.fileId === f.id).length, (f.hash || '').slice(0, 16)]),
    { styles: { fontSize: 7.5, cellPadding: 1.4 }, columnStyles: { 0: { cellWidth: 14 }, 2: { cellWidth: 16, halign: 'right' }, 3: { cellWidth: 36 } } });
  para('Each document is in the Receipts folder of the audit pack; the "Records" sheet of the workbook links every figure to its file.', { size: 9, color: MUTED });

  // ---------------- Contents, header, footer ----------------
  doc.setPage(contentsPage);
  let ty = tocY;
  toc.forEach(e => {
    font(e.sub ? 9 : 10, e.sub ? 'normal' : 'bold', e.sub ? MUTED : INK);
    const label = (e.sub ? '      ' : '') + e.num + '   ' + e.text;
    doc.text(label, M, ty); doc.text(String(e.page), M + CW, ty, { align: 'right' });
    doc.setDrawColor(229, 231, 235); doc.setLineWidth(0.2); doc.line(M + doc.getTextWidth(label) + 2, ty, M + CW - 8, ty);
    ty += e.sub ? 5 : 6.5;
  });
  const pages = doc.getNumberOfPages();
  for (let p = 2; p <= pages; p++) {
    doc.setPage(p); font(8, 'normal', MUTED);
    doc.text(name + '  |  ESG Report ' + year, M, 12); doc.text('SEDG v2 Basic', W - M, 12, { align: 'right' });
    doc.setDrawColor(...MINT); doc.setLineWidth(0.4); doc.line(M, 14.5, W - M, 14.5);
    doc.text('Prepared with Aethera SME ESG Desk  |  Not externally assured', M, H - 10);
    doc.text('Page ' + p + ' of ' + pages, W - M, H - 10, { align: 'right' });
  }
  return { blob: doc.output('blob'), year, fileName: 'ESG Report (SEDG Basic) - ' + (clean(co.name).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Company') + ' - ' + year + '.pdf' };
}
