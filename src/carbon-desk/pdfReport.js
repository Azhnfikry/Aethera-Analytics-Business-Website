// GHG Inventory Report (PDF), following the structure of the PARC Subang Jaya GHG inventory report, without pictures:
// cover, document control & contents, executive summary, profile, framework, boundaries, methodology, data, results,
// hotspots, data quality, recommendations, green financing, appendices A-C.
import { CATEGORIES, GRID, GWP, GRID_SOURCE, FUEL_SOURCE } from './factors.js';
import { buildInventory, MONTHS, RECOMMEND } from './inventory.js';
import { matchProgrammes } from './Finance.jsx';
import { PLAN_OPTIONS, PROGRAMMES_CHECKED } from './financing.ts';

const GREEN = [6, 95, 70], MINT = [209, 250, 229], BAND = [240, 253, 244], INK = [23, 23, 23], MUTED = [107, 114, 128];
// Helvetica in jsPDF is Latin-1 only
const clean = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/…/g, '...').replace(/₂/g, '2').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/[^\x00-\xFF]/g, '');
const n = (x, d = 2) => Number(x || 0).toLocaleString('en-MY', { minimumFractionDigits: d, maximumFractionDigits: d });
const t = kg => n(kg / 1000, 2);
const pct = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '-';

/** Chooses the report year: the company's reporting year, or the latest year that has data. */
function reportYear(state) {
  const want = String(state.company.year);
  const ys = state.records.filter(r => /^\d{4}-\d{2}$/.test(r.period || '') && CATEGORIES[r.category] && CATEGORIES[r.category].scope && r.status !== 'excluded')
    .map(r => r.period.slice(0, 4));
  return !ys.length || ys.includes(want) ? want : ys.sort().pop();
}

export async function buildReportPdf(state) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const year = reportYear(state);
  const inv = buildInventory(state, year);
  const co = state.company, T = inv.totals[year], src = inv.sources, P = inv.perSource[year];
  const name = clean(co.name) || 'Company';
  const today = new Date().toISOString().slice(0, 10);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 18, CW = W - 2 * M;
  let y = 0;
  const toc = [];

  const font = (size, style = 'normal', color = INK) => { doc.setFont('helvetica', style); doc.setFontSize(size); doc.setTextColor(...color); };
  const page = () => { doc.addPage(); y = 24; };
  const ensure = h => { if (y + h > H - 20) page(); };
  const heading = (num, text, newPage) => {
    if (newPage) page(); else ensure(22);
    toc.push({ num, text, page: doc.getNumberOfPages(), level: num.includes('.') ? 2 : 1 });
    if (num.includes('.')) { font(11.5, 'bold', GREEN); doc.text(num + '  ' + text, M, y); y += 6.5; return; }
    font(16, 'bold', GREEN); doc.text((num ? num + '  ' : '') + text, M, y);
    doc.setDrawColor(...GREEN); doc.setLineWidth(0.6); doc.line(M, y + 2.2, M + CW, y + 2.2); y += 10;
  };
  const para = (text, opts = {}) => {
    font(opts.size || 10, opts.style || 'normal', opts.color || INK);
    const lines = doc.splitTextToSize(clean(text), CW - (opts.indent || 0));
    const lh = (opts.size || 10) * 0.45;
    lines.forEach(l => { ensure(lh); doc.text(l, M + (opts.indent || 0), y); y += lh; });
    y += opts.after ?? 3;
  };
  const bullets = (items, opts = {}) => items.forEach(it => {
    font(opts.size || 10); const lines = doc.splitTextToSize(clean(it), CW - 6), lh = (opts.size || 10) * 0.45;
    ensure(lh * lines.length);
    doc.setFillColor(...GREEN); doc.circle(M + 2, y - 1.2, 0.8, 'F');
    lines.forEach(l => { doc.text(l, M + 6, y); y += lh; }); y += 1.2;
  });
  const table = (head, body, opts = {}) => {
    autoTable(doc, Object.assign({
      startY: y, head: [head.map(clean)], body: body.map(r => r.map(c => typeof c === 'object' && c && 'content' in c ? Object.assign({}, c, { content: clean(c.content) }) : clean(c))),
      margin: { left: M, right: M, top: 24, bottom: 20 }, theme: 'grid', rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.8, textColor: INK, lineColor: [229, 231, 235], lineWidth: 0.2, valign: 'middle' },
      headStyles: { fillColor: GREEN, textColor: 255, fontStyle: 'bold', halign: 'left' },
      alternateRowStyles: { fillColor: BAND }
    }, opts));
    y = doc.lastAutoTable.finalY + 6;
  };
  const totalRow = cells => cells.map(c => ({ content: c, styles: { fontStyle: 'bold', fillColor: MINT, textColor: GREEN } }));
  const right = cols => Object.fromEntries(cols.map(i => [i, { halign: 'right' }]));

  // ---------------- Cover ----------------
  doc.setFillColor(...GREEN); doc.rect(0, 0, W, 118, 'F');
  font(11, 'bold', [167, 243, 208]); doc.text('AETHERA SME CARBON DESK', M, 30);
  font(30, 'bold', [255, 255, 255]); doc.text('Greenhouse Gas', M, 58); doc.text('Inventory Report', M, 71);
  font(14, 'normal', [209, 250, 229]); doc.text('Carbon Footprint ' + year + '  |  Scope 1 and Scope 2', M, 86);
  font(20, 'bold', INK); doc.text(doc.splitTextToSize(name, CW), M, 142);
  font(11, 'normal', MUTED);
  [['Reporting period', '1 January ' + year + ' - 31 December ' + year], ['Standard', 'GHG Protocol Corporate Accounting and Reporting Standard'],
    ['Scope 2 method', 'Location-based (' + inv.gridLabel + ')'], ['Version', '1.0  |  ' + today]].forEach(([k, v], i) => {
    font(9, 'bold', MUTED); doc.text(k.toUpperCase(), M, 162 + i * 13);
    font(11, 'normal', INK); doc.text(clean(v), M, 167.5 + i * 13);
  });
  doc.setFillColor(...MINT); doc.roundedRect(M, 220, CW, 34, 3, 3, 'F');
  font(9, 'bold', GREEN); doc.text('TOTAL EMISSIONS ' + year, M + 8, 231);
  font(24, 'bold', GREEN); doc.text(t(T.total) + ' t CO2e', M + 8, 245);
  font(9, 'normal', GREEN);
  doc.text('Scope 1: ' + t(T.s1) + ' t (' + pct(T.s1, T.total) + ')', M + 112, 236);
  doc.text('Scope 2: ' + t(T.s2) + ' t (' + pct(T.s2, T.total) + ')', M + 112, 243);
  font(8, 'normal', MUTED);
  doc.text('Self-declared inventory prepared from the company\'s own receipts, bills and ERP records. Not third-party verified.', M, 280);

  // ---------------- Document control & contents (contents filled in at the end) ----------------
  page();
  const contentsPage = doc.getNumberOfPages();
  font(16, 'bold', GREEN); doc.text('Document control', M, y); y += 6;
  table(['Item', 'Detail'], [
    ['Document', 'Greenhouse Gas Inventory Report ' + year], ['Organisation', name], ['Reporting period', '1 January - 31 December ' + year],
    ['Scopes', 'Scope 1 (direct fuel combustion) and Scope 2 (purchased electricity)'], ['Version', '1.0'], ['Date', today],
    ['Prepared with', 'Aethera SME Carbon Desk (aethera-sme.vercel.app)'], ['Verification', 'Not verified by a third party']
  ], { columnStyles: { 0: { cellWidth: 45, fontStyle: 'bold' } } });
  font(16, 'bold', GREEN); doc.text('Contents', M, y + 4);
  const tocY = y + 12;

  // ---------------- 1 Executive summary ----------------
  const ranked = src.slice().sort((a, b) => P[b.id].kg - P[a.id].kg).filter(s => P[s.id].kg > 0);
  const monthsWithData = MONTHS.filter((_, i) => src.some(s => inv.activity[year][i][s.id])).length;
  const emp = Number(co.employees) || 0;
  heading('1', 'Executive summary', true);
  para(name + ' emitted ' + t(T.total) + ' tonnes of carbon dioxide equivalent (t CO2e) from Scope 1 and Scope 2 sources in ' + year +
    '. Scope 1 (fuel burned in the company\'s own generators, equipment and vehicles) was ' + t(T.s1) + ' t CO2e (' + pct(T.s1, T.total) +
    ') and Scope 2 (purchased electricity, location-based) was ' + t(T.s2) + ' t CO2e (' + pct(T.s2, T.total) + ').');
  table(['Indicator', 'Value'], [
    ['Total emissions (Scope 1 + 2)', t(T.total) + ' t CO2e'], ['Scope 1 - direct fuel combustion', t(T.s1) + ' t CO2e (' + pct(T.s1, T.total) + ')'],
    ['Scope 2 - purchased electricity', t(T.s2) + ' t CO2e (' + pct(T.s2, T.total) + ')'],
    ['Intensity per employee', emp ? n(T.total / 1000 / emp) + ' t CO2e per employee' : 'Not calculated (number of employees not given)'],
    ['Months with data', monthsWithData + ' of 12'], ['Evidence files / records', inv.files + ' files / ' + src.reduce((a, s) => a + P[s.id].records, 0) + ' records']
  ], { columnStyles: { 0: { cellWidth: 70, fontStyle: 'bold' } } });
  font(11.5, 'bold', GREEN); doc.text('Key findings', M, y); y += 6;
  const finds = [];
  if (ranked[0]) finds.push(ranked[0].label + ' is the largest source: ' + t(P[ranked[0].id].kg) + ' t CO2e, ' + pct(P[ranked[0].id].kg, T.total) + ' of the total.');
  if (ranked[1]) finds.push(ranked[1].label + ' is second: ' + t(P[ranked[1].id].kg) + ' t CO2e (' + pct(P[ranked[1].id].kg, T.total) + ').');
  if (ranked.length > 2) finds.push('The top ' + Math.min(3, ranked.length) + ' sources make up ' + pct(ranked.slice(0, 3).reduce((a, s) => a + P[s.id].kg, 0), T.total) + ' of emissions.');
  if (monthsWithData < 12) finds.push('Data covers ' + monthsWithData + ' of 12 months; the total is likely understated until the missing months are added (see section 9).');
  if (inv.toCheck) finds.push(inv.toCheck + ' record(s) are still marked "Check" and should be confirmed against their receipts.');
  const shownFin = (state.profile && state.profile.plans.length) ? matchProgrammes(state.profile, co.region).filter(m => m.fit !== 'none') : [];
  if (shownFin.length) finds.push(shownFin.length + ' green financing or tax incentive programme(s) may support the planned projects (section 11).');
  if (!finds.length) finds.push('No Scope 1 or Scope 2 activity data was found for ' + year + '.');
  bullets(finds);

  // ---------------- 2 Organisational profile ----------------
  heading('2', 'Organisational profile');
  table(['Item', 'Detail'], [['Organisation', name], ['Sector', clean(co.sector) || '-'], ['Location / grid region', inv.gridLabel],
    ['Employees', emp || '-'], ['Reporting year', year], ['Consolidation approach', 'Operational control']],
  { columnStyles: { 0: { cellWidth: 60, fontStyle: 'bold' } } });

  // ---------------- 3 Reporting framework ----------------
  heading('3', 'Reporting framework');
  para('This inventory follows the GHG Protocol Corporate Accounting and Reporting Standard (WRI/WBCSD). It applies the principles of relevance, completeness, consistency, transparency and accuracy. Scope 2 is reported using the location-based method with the Malaysian grid emission factor. Global warming potentials (GWPs) are from the IPCC Fifth Assessment Report (AR5): CH4 = ' + GWP.ch4 + ', N2O = ' + GWP.n2o + '.');
  para('Scope 3 (value chain) emissions are outside the scope of this report.');

  // ---------------- 4 Boundaries ----------------
  heading('4', 'Organisational and operational boundaries');
  para('Organisational boundary: operational control - all facilities and vehicles the company operates are included. Operational boundary: the sources below.');
  const ALL = ['diesel_stationary', 'diesel_vehicles', 'petrol_vehicles', 'lpg', 'fuel_oil', 'natural_gas', 'electricity'];
  table(['Scope', 'Source', 'Included', 'Justification'], ALL.map(id => {
    const has = src.some(s => s.id === id);
    return ['Scope ' + CATEGORIES[id].scope, CATEGORIES[id].label, has ? 'Yes' : 'No',
      has ? 'Activity data found in receipts, bills or ERP records' : 'No activity data in ' + year + ' (not used, or not yet uploaded)'];
  }).concat([['Scope 3', 'Value chain (purchased goods, transport, travel, waste...)', 'No', 'Outside the scope of this report']]),
  { columnStyles: { 0: { cellWidth: 18 }, 1: { cellWidth: 55 }, 2: { cellWidth: 18 } } });

  // ---------------- 5 Methodology ----------------
  heading('5', 'Methodology');
  para('Emissions = Activity data x Emission factor. For fuels, each gas is calculated separately and converted to CO2 equivalent:');
  para('CO2e = CO2 + (CH4 x ' + GWP.ch4 + ') + (N2O x ' + GWP.n2o + ')', { style: 'bold', indent: 6 });
  para('Electricity: kWh x grid emission factor (' + GRID[inv.region].kgPerKwh + ' kg CO2e/kWh, ' + inv.gridLabel + ').', { indent: 0 });
  bullets([
    'Fuel factors: ' + FUEL_SOURCE + '.', 'Grid factor: ' + GRID_SOURCE + '.',
    'Utility bills (PDF) are read with fixed rules for Malaysian bill layouts; ERP exports are read with column and keyword rules; photos of receipts are read by an AI reader. Every figure is shown to the company for confirmation and kept with its evidence file.',
    'Where an ERP line gives only a ringgit amount, the quantity is estimated from the spend and marked "estimated" in the records.'
  ]);

  // ---------------- 6 Data sources ----------------
  heading('6', 'Data sources and key assumptions');
  table(['Source', 'Records', 'Evidence files', 'Months with data', 'Read by', 'Estimated'], src.map(s => {
    const p = P[s.id];
    return [s.label, p.records, p.files.size, p.months + ' / 12', Array.from(p.readBy).filter(Boolean).join(', ') || '-', p.estimated || '-'];
  }), { columnStyles: right([1, 2, 3, 5]) });
  bullets([
    'Each receipt or bill is counted in the month printed on it (billing period or receipt date).',
    'Diesel bought for generators and equipment is treated separately from diesel for vehicles, because their CH4 and N2O factors differ.',
    'Records the company marked "excluded" are left out (' + inv.excluded + ' record(s)).',
    inv.otherYears ? inv.otherYears + ' record(s) dated outside ' + year + ' are kept in the workbook but not counted in this report.' : 'All counted records fall within ' + year + '.'
  ]);

  // ---------------- 7 Results ----------------
  heading('7', 'Results', true);
  heading('7.1', 'By scope');
  table(['Scope', 'Description', 't CO2e', 'Share'], [
    ['Scope 1', 'Direct emissions from fuel burned in owned or controlled equipment and vehicles', t(T.s1), pct(T.s1, T.total)],
    ['Scope 2', 'Indirect emissions from purchased electricity (location-based)', t(T.s2), pct(T.s2, T.total)],
    totalRow(['Total', '', t(T.total), T.total ? '100%' : '-'])
  ], { columnStyles: { 0: { cellWidth: 20 }, 2: { halign: 'right', cellWidth: 25 }, 3: { halign: 'right', cellWidth: 20 } } });
  const refr = ((state.esg && state.esg.refrigerants) || []).filter(x => Number(x.kg) > 0);
  if (refr.length) para('Refrigerant recharged (' + refr.map(x => x.gas + ' ' + x.kg + ' kg').join(', ') + ', from the ESG form) is added to Scope 1 in the ESG report (SEDG E1.1). This inventory covers fuel combustion and purchased electricity read from documents.', { size: 9, color: MUTED });
  heading('7.2', 'By source');
  table(['Scope', 'Source', 'Activity', 'Unit', 't CO2e', 'Share'], src.map(s => ['Scope ' + s.scope, s.label, n(P[s.id].qty), s.unit, t(P[s.id].kg), pct(P[s.id].kg, T.total)])
    .concat([totalRow(['', 'Total', '', '', t(T.total), T.total ? '100%' : '-'])]), { columnStyles: right([2, 4, 5]) });
  heading('7.3', 'By greenhouse gas');
  const gasSum = k => src.reduce((a, s) => a + (P[s.id][k] || 0), 0);
  const elec = src.filter(s => !s.gas).reduce((a, s) => a + P[s.id].kg, 0);
  table(['Gas', 't CO2e', 'Share'], [['CO2 (fuels)', t(gasSum('co2')), pct(gasSum('co2'), T.total)], ['CH4 (fuels, x' + GWP.ch4 + ')', n(gasSum('ch4e') / 1000, 3), pct(gasSum('ch4e'), T.total)],
    ['N2O (fuels, x' + GWP.n2o + ')', n(gasSum('n2oe') / 1000, 3), pct(gasSum('n2oe'), T.total)], ['Electricity (combined CO2e grid factor)', t(elec), pct(elec, T.total)],
    totalRow(['Total', t(T.total), T.total ? '100%' : '-'])], { columnStyles: right([1, 2]) });
  heading('7.4', 'By month');
  const mk = MONTHS.map((m, i) => { let s1 = 0, s2 = 0; src.forEach(s => { const k = (inv.activity[year][i][s.id] || 0) * s.ef; if (s.scope === 1) s1 += k; else s2 += k; }); return [m + ' ' + year, s1, s2]; });
  table(['Month', 'Scope 1 (t CO2e)', 'Scope 2 (t CO2e)', 'Total (t CO2e)'], mk.map(([m, a, b]) => [m, a ? t(a) : '-', b ? t(b) : '-', a + b ? t(a + b) : '-'])
    .concat([totalRow(['Total', t(T.s1), t(T.s2), t(T.total)])]), { columnStyles: right([1, 2, 3]) });

  // ---------------- 8 Hotspots ----------------
  heading('8', 'Emission hotspots');
  let cum = 0;
  table(['Rank', 'Source', 't CO2e', 'Share', 'Cumulative'], ranked.map((s, i) => { cum += P[s.id].kg; return [i + 1, s.label, t(P[s.id].kg), pct(P[s.id].kg, T.total), pct(cum, T.total)]; }),
    { columnStyles: Object.assign({ 0: { cellWidth: 14 } }, right([2, 3, 4])) });
  if (ranked[0]) para('Focus reduction efforts on ' + ranked.slice(0, 2).map(s => s.label.toLowerCase()).join(' and ') + ', which together account for ' +
    pct(ranked.slice(0, 2).reduce((a, s) => a + P[s.id].kg, 0), T.total) + ' of Scope 1 and 2 emissions.');

  // ---------------- 9 Data quality ----------------
  heading('9', 'Data quality and limitations');
  const gaps = src.filter(s => P[s.id].months < 12).map(s => [s.label, P[s.id].missingMonths.join(', ')]);
  heading('9.1', 'Data gaps');
  if (gaps.length) table(['Source', 'Months with no data'], gaps, { columnStyles: { 0: { cellWidth: 55 } } });
  else para('Every included source has data for all 12 months.');
  heading('9.2', 'Unusual months (more than 30% from the source\'s monthly average)');
  const outl = [];
  src.forEach(s => {
    const vals = inv.activity[year].map(m => m[s.id] || 0), have = vals.filter(v => v > 0);
    if (have.length < 3) return;
    const avg = have.reduce((a, v) => a + v, 0) / have.length;
    vals.forEach((v, i) => { if (v > 0 && Math.abs(v - avg) / avg > 0.3) outl.push([s.label, MONTHS[i] + ' ' + year, n(v) + ' ' + s.unit, n(avg) + ' ' + s.unit, (v > avg ? '+' : '') + (100 * (v - avg) / avg).toFixed(0) + '%']); });
  });
  if (outl.length) table(['Source', 'Month', 'Activity', 'Monthly average', 'Difference'], outl.slice(0, 20), { columnStyles: right([2, 3, 4]) });
  else para('No month differs from its source\'s average by more than 30% (sources with at least 3 months of data).');
  if (outl.length > 20) para('... and ' + (outl.length - 20) + ' more (see the workbook).', { size: 9, color: MUTED });
  heading('9.3', 'Other limitations');
  bullets([
    inv.toCheck ? inv.toCheck + ' record(s) are marked "Check" (read with lower confidence) and are included as read.' : 'All records were confirmed or read by rules with high confidence.',
    inv.noMonth ? inv.noMonth + ' record(s) have no month and are not counted.' : 'Every counted record has a month.',
    'Spend-based estimates (ERP lines with only a ringgit amount) are less accurate than metered quantities.',
    'The grid factor is a national average; it does not reflect a green electricity tariff or on-site solar.'
  ]);

  // ---------------- 10 Recommendations ----------------
  heading('10', 'Recommendations');
  table(['Source', 'Recommended action', 'Reduction potential', 'Timeframe'], ranked.map(s => [s.label].concat(RECOMMEND[s.id] || ['-', '-', '-']))
    .concat([['Data', 'Upload every month\'s bills and fuel receipts (or the ERP export) so the next inventory covers all 12 months.', '-', 'Ongoing']]),
  { columnStyles: { 0: { cellWidth: 38 }, 2: { cellWidth: 25 }, 3: { cellWidth: 25 } } });

  // ---------------- 11 Green financing ----------------
  heading('11', 'Green financing and tax incentives', true);
  const plans = (state.profile && state.profile.plans) || [];
  if (!plans.length) para('No planned projects were selected. In the tool, open "Green financing" and tick the projects you plan (for example rooftop solar or energy-efficiency upgrades) to list the programmes that may support them.');
  else {
    para('Planned projects: ' + plans.map(p => (PLAN_OPTIONS.find(o => o.id === p) || { label: p }).label).join('; ') + '.');
    if (!shownFin.length) para('None of the tracked programmes match the answers given.');
    else {
      table(['Programme', 'Type', 'Agency', 'Fit'], shownFin.map(m => [m.programme.name, m.programme.type, m.programme.agency,
        { content: m.fit === 'explore' ? 'Worth exploring' : 'Check criteria', styles: { fontStyle: 'bold', textColor: m.fit === 'explore' ? GREEN : [180, 83, 9] } }]),
      { columnStyles: { 3: { cellWidth: 28 } } });
      shownFin.forEach(m => {
        const p = m.programme;
        ensure(20);
        font(11, 'bold', GREEN); doc.text(clean(p.name), M, y); y += 5;
        para(p.summary + ' ' + m.reason, { size: 9.5, after: 1.5 });
        bullets(p.points, { size: 9 });
        font(9, 'normal', [37, 99, 235]); ensure(5); doc.textWithLink(clean(p.urlLabel || p.url), M + 6, y, { url: p.url }); y += 7;
      });
    }
    para('Programmes checked ' + PROGRAMMES_CHECKED + '. This is a starting point, not a decision on eligibility. Schemes, allocations and deadlines change often: confirm with the agency or a participating bank before applying.', { size: 8.5, color: MUTED });
  }

  // ---------------- Appendices ----------------
  heading('A', 'Appendix A - Monthly activity data', true);
  table(['Month'].concat(src.map(s => s.label + ' (' + s.unit + ')')), MONTHS.map((m, i) => [m].concat(src.map(s => inv.activity[year][i][s.id] ? n(inv.activity[year][i][s.id]) : '-')))
    .concat([totalRow(['Total'].concat(src.map(s => n(P[s.id].qty))))]),
  { styles: { fontSize: 7.5, cellPadding: 1.5, halign: 'right' }, columnStyles: { 0: { halign: 'left' } } });
  heading('B', 'Appendix B - Emission factors');
  table(['Source', 'Unit', 'CO2', 'CH4', 'N2O', 'kg CO2e / unit', 'Source of factor'], ALL.map(id => {
    const c = CATEGORIES[id], e = id === 'electricity';
    return [c.label, c.unit, e ? '-' : n(c.gas.co2, 4), e ? '-' : c.gas.ch4.toFixed(6), e ? '-' : c.gas.n2o.toFixed(6), n(e ? GRID[inv.region].kgPerKwh : c.kgPerUnit, 4),
      e ? 'Energy Commission GEF 2024, ' + inv.gridLabel : 'IPCC 2006 Tier 1, AR5 GWP'];
  }), { styles: { fontSize: 7.5, cellPadding: 1.5 }, columnStyles: right([2, 3, 4, 5]) });
  para('CO2, CH4 and N2O in kg per unit. kg CO2e per unit = CO2 + CH4 x ' + GWP.ch4 + ' + N2O x ' + GWP.n2o + '.', { size: 8.5, color: MUTED });
  heading('C', 'Appendix C - Calculation worksheet');
  table(['Source', 'Activity', 'Unit', 'Factor (kg CO2e/unit)', 'kg CO2e', 't CO2e'], src.map(s => [s.label, n(P[s.id].qty), s.unit, n(s.ef, 4), n(P[s.id].kg, 1), t(P[s.id].kg)])
    .concat([totalRow(['Total', '', '', '', n(T.total, 1), t(T.total)])]), { columnStyles: right([1, 3, 4, 5]) });
  para('Every figure can be traced to its receipt, bill or ERP line: see the "Records" sheet of the GHG Calculation Workbook and the Receipts folder in the audit pack.', { size: 9, color: MUTED });

  // ---------------- Contents (page 2) ----------------
  doc.setPage(contentsPage);
  let ty = tocY;
  toc.forEach(e => {
    const sub = e.level === 2;
    font(sub ? 9 : 10, sub ? 'normal' : 'bold', sub ? MUTED : INK);
    const label = (sub ? '      ' : '') + e.num + '   ' + e.text;
    doc.text(label, M, ty); doc.text(String(e.page), M + CW, ty, { align: 'right' });
    doc.setDrawColor(229, 231, 235); doc.setLineWidth(0.2); doc.line(M + doc.getTextWidth(label) + 2, ty, M + CW - 8, ty);
    ty += sub ? 5 : 6.5;
  });

  // ---------------- Header and footer on every page but the cover ----------------
  const pages = doc.getNumberOfPages();
  for (let p = 2; p <= pages; p++) {
    doc.setPage(p);
    font(8, 'normal', MUTED);
    doc.text(name + '  |  GHG Inventory Report ' + year, M, 12);
    doc.text('Scope 1 and 2', W - M, 12, { align: 'right' });
    doc.setDrawColor(...MINT); doc.setLineWidth(0.4); doc.line(M, 14.5, W - M, 14.5);
    doc.text('Prepared with Aethera SME Carbon Desk  |  Not third-party verified', M, H - 10);
    doc.text('Page ' + p + ' of ' + pages, W - M, H - 10, { align: 'right' });
  }
  return { blob: doc.output('blob'), year, fileName: 'GHG Inventory Report - ' + (clean(co.name).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Company') + ' - ' + year + '.pdf' };
}
