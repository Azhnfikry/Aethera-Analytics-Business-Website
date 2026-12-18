import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Upload, FileText, Image as ImageIcon, Sheet, Download, Printer, Trash2, CheckCircle2, AlertTriangle, Eye, Loader2, Building2, Flame, Zap, Ban, ClipboardList, FileSpreadsheet, Landmark, Files, PlayCircle, Circle, CircleDot } from 'lucide-react';
import { CATEGORIES, GRID, GRID_SOURCE, FUEL_SOURCE, kgCO2e } from './factors.js';
import { loadState, saveState, saveFile, getFile, deleteFile } from './db.js';
import { sha256, kindOf, readWithAI, readSpreadsheet, expandZips } from './readers.js';
import { buildPack, summarise } from './exportPack.js';
import { readPdfWithParcRules } from './parcBills.js';
import { readSapExport } from './sapErp.js';
import Finance, { DEFAULT_PROFILE } from './Finance.jsx';
import EsgForm from './EsgForm.jsx';
import Questionnaire from './Questionnaire.jsx';
import { ESG_DEFAULTS, computeEsg, sedgBasic } from './esg.js';
import { evidencePath } from './exportPack.js';
import { DEMO_COMPANY, DEMO_ESG, DEMO_CSV } from './demoCompany.js';
import { LANGS, LangContext, initialLang, storeLang, translate } from './i18n.jsx';
import Guide, { guideSteps } from './Guide.jsx';

const YEAR = new Date().getFullYear();
const EMPTY = { company: { name: '', year: String(YEAR - 1), sector: '', region: 'peninsular', employees: '' }, profile: DEFAULT_PROFILE, esg: ESG_DEFAULTS, questionnaire: null, library: {}, files: [], records: [], seq: 0 };
const TABS = [['data', 'Documents', Files], ['esg', 'ESG form', ClipboardList], ['questionnaire', 'Buyer questionnaire', FileSpreadsheet], ['finance', 'Green financing', Landmark]];
const t2 = kg => (kg / 1000).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const input = 'w-full bg-white border border-neutral-300 rounded-md px-2.5 py-1.5 text-sm focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15';
const label = 'block font-mono text-[10px] font-bold text-neutral-600 tracking-wider uppercase mb-1';
const STATUS = {
  confirmed: ['Confirmed', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  auto: ['Read', 'bg-sky-50 text-sky-700 border-sky-200'],
  review: ['Check', 'bg-amber-50 text-amber-800 border-amber-200'],
  excluded: ['Excluded', 'bg-neutral-100 text-neutral-500 border-neutral-200']
};

export default function App() {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState([]);   // [{ name, msg }]
  const [notices, setNotices] = useState([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [drag, setDrag] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [making, setMaking] = useState('');
  const [tab, setTab] = useState('data');
  const [lang, setLang] = useState(initialLang);
  const [showGuide, setShowGuide] = useState(() => { try { return localStorage.getItem('aethera-guide') !== 'hidden'; } catch { return true; } });
  const companyRef = useRef(null);
  const pick = useRef(null);
  const latest = useRef(null);
  latest.current = state;

  useEffect(() => { loadState().then(s => setState(s ? Object.assign({}, EMPTY, s, { company: Object.assign({}, EMPTY.company, s.company), profile: Object.assign({}, DEFAULT_PROFILE, s.profile), esg: Object.assign({}, ESG_DEFAULTS, s.esg) }) : EMPTY)); }, []);
  useEffect(() => { if (state) saveState(state); }, [state]);
  const sum = useMemo(() => state ? summarise(state) : null, [state]);
  const esg = useMemo(() => state ? computeEsg(state) : null, [state]);
  const sedg = useMemo(() => esg ? sedgBasic(esg) : [], [esg]);
  useEffect(() => { storeLang(lang); }, [lang]);
  if (!state) return null;
  const t = (s, v) => translate(lang, s, v);

  const co = state.company;
  const setEsg = patch => setState(s => Object.assign({}, s, { esg: Object.assign({}, ESG_DEFAULTS, s.esg, patch) }));
  const setCo = patch => setState(s => Object.assign({}, s, { company: Object.assign({}, s.company, patch) }));
  const setRec = (id, patch) => setState(s => Object.assign({}, s, { records: s.records.map(r => r.id === id ? Object.assign({}, r, patch) : r) }));
  const removeRec = id => setState(s => Object.assign({}, s, { records: s.records.filter(r => r.id !== id) }));

  const note = msg => setNotices(n => n.concat(msg).slice(-8));

  /** Many files at once: zips are unpacked, then up to 3 files are read at the same time. */
  async function addFiles(list) {
    const files = await expandZips(Array.from(list), note);
    if (!files.length) return;
    const batch = new Set();   // hashes in this batch, so the same file picked twice is caught too
    setProgress(p => ({ done: p.done, total: p.total + files.length }));
    let next = 0;
    const worker = async () => { while (next < files.length) { const f = files[next++]; await addOne(f, batch); setProgress(p => ({ done: p.done + 1, total: p.total })); } };
    await Promise.all([worker(), worker(), worker()]);
    setProgress(p => (p.done >= p.total ? { done: 0, total: 0 } : p));
  }

  async function addOne(file, batch) {
    const kind = kindOf(file);
    if (kind === 'other') { note(t('{name}: only photos, PDFs, Excel, CSV and zip files can be read.', { name: file.name })); return; }
    const key = file.name + ':' + file.size + ':' + Math.random();
    setBusy(b => b.concat({ key, name: file.name, msg: kind === 'erp' ? t('Reading ERP export…') : t('Reading…') }));
    try {
      const hash = await sha256(file);
      const dup = latest.current.files.find(f => f.hash === hash);
      if (dup) { note(t('{name} was already uploaded as {id} ({old}). Skipped.', { name: file.name, id: dup.id, old: dup.name })); return; }
      if (batch.has(hash)) { note(t('{name} is the same file as another one in this upload. Skipped.', { name: file.name })); return; }
      batch.add(hash);
      let items = [], readBy = kind === 'erp' ? 'ERP rules' : 'AI reader', msg = '';
      try { const r = await readAny(file, kind); items = r.items; readBy = r.readBy; }
      catch (e) { msg = e.message; readBy = 'Manual'; items = [{ category: 'other', quantity: null, confidence: 0, note: e.message }]; }
      if (kind === 'erp' && !items.length && readBy === 'ERP rules') msg = t('No fuel, electricity, water or waste lines found in this file.');
      if (!items.length) items = [];
      setState(s => {
        const fid = 'F' + String(s.seq + 1).padStart(3, '0');
        let seq = s.seq + 1;
        const recs = items.map(i => {
          seq++;
          const lowConf = i.quantity === null || i.quantity === undefined || (i.confidence ?? 0) < 0.75 || i.category === 'other';
          const sameBill = s.records.find(r => r.status !== 'excluded' && r.category === i.category && r.period && r.period === i.period &&
            ((i.account && r.account === i.account) || (i.amount_rm && r.amount_rm === i.amount_rm && r.vendor === i.vendor)));
          return Object.assign({ id: 'R' + String(seq).padStart(4, '0'), fileId: fid, readBy: readBy, date: '', period: '', vendor: '', account: '', reference: '', amount_rm: null },
            i, { unit: i.unit || CATEGORIES[i.category].unit, status: sameBill ? 'review' : lowConf ? 'review' : 'auto',
              note: [i.note, sameBill ? 'Possible duplicate of ' + sameBill.id + ' (same month and account/amount).' : ''].filter(Boolean).join(' ') });
        });
        const f = { id: fid, name: file.name, kind, type: file.type, size: file.size, hash, addedAt: new Date().toISOString(), note: msg };
        saveFile(fid, file);
        return Object.assign({}, s, { seq, files: s.files.concat(f), records: s.records.concat(recs) });
      });
      if (msg) note(file.name + ': ' + msg);
    } finally {
      setBusy(b => b.filter(x => x.key !== key));
    }
  }

  /** Reads a stored file again (e.g. after the reader was busy) and replaces its records. */
  async function readAgain(fileId) {
    const f = latest.current.files.find(x => x.id === fileId);
    const blob = await getFile(fileId);
    if (!f || !blob) return;
    const file = new File([blob], f.name, { type: f.type });
    setBusy(b => b.concat({ key: 'again:' + fileId, name: f.name, msg: t('Reading again…') }));
    try {
      const { items, readBy } = await readAny(file, f.kind);
      setState(s => {
        let seq = s.seq;
        const recs = items.map(i => {
          seq++;
          const lowConf = i.quantity === null || i.quantity === undefined || (i.confidence ?? 0) < 0.75 || i.category === 'other';
          return Object.assign({ id: 'R' + String(seq).padStart(4, '0'), fileId, readBy: readBy, date: '', period: '', vendor: '', account: '', reference: '', amount_rm: null },
            i, { unit: i.unit || CATEGORIES[i.category].unit, status: lowConf ? 'review' : 'auto', note: i.note || '' });
        });
        return Object.assign({}, s, { seq, records: s.records.filter(r => r.fileId !== fileId).concat(recs) });
      });
    } catch (e) { note(f.name + ': ' + e.message); }
    finally { setBusy(b => b.filter(x => x.key !== 'again:' + fileId)); }
  }

  /** ERP/Excel -> keyword rules; PDF -> PARC bill rules first, AI only if PARC does not recognise it; photo -> AI. */
  async function readAny(file, kind) {
    if (kind === 'erp') {
      const sap = await readSapExport(file, latest.current.company.year).catch(() => null);
      if (sap) {
        if (!sap.items.length) note(t('{name}: {label} - no Scope 1 or 2 lines ({n} Scope 3 lines not included). Kept as evidence.', { name: file.name, label: sap.label, n: sap.skipped }));
        else if (sap.skipped) note(t('{name}: {n} Scope 1/2 lines read; {m} Scope 3 lines not included.', { name: file.name, n: sap.items.length, m: sap.skipped }));
        return { items: sap.items, readBy: 'SAP ERP rules' };
      }
      return { items: await readSpreadsheet(file), readBy: 'ERP rules' };
    }
    if (kind === 'pdf') {
      const rows = await readPdfWithParcRules(file).catch(() => null);
      if (rows) return { items: rows, readBy: 'PARC rules' };
    }
    return { items: await readWithAI(file), readBy: 'AI reader' };
  }

  async function openFile(fileId) {
    const blob = await getFile(fileId);
    if (blob) window.open(URL.createObjectURL(blob), '_blank', 'noopener');
  }
  async function removeFile(fileId) {
    if (!window.confirm(t('Delete this file and all records read from it?'))) return;
    await deleteFile(fileId);
    setState(s => Object.assign({}, s, { files: s.files.filter(f => f.id !== fileId), records: s.records.filter(r => r.fileId !== fileId) }));
  }
  async function exportPack() {
    setExporting(true);
    try {
      const blob = await buildPack(state);
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'Aethera ESG Pack - ' + (co.name || 'Company') + ' - ' + co.year + '.zip' });
      document.body.appendChild(a); a.click(); a.remove();
      setState(s => Object.assign({}, s, { exportedAt: new Date().toISOString() }));
    } catch (e) { note(t('Export failed:') + ' ' + e.message); }
    setExporting(false);
  }
  async function downloadReport(which) {
    setMaking(which);
    try {
      const r = which === 'esg' ? await (await import('./esgReport.js')).buildEsgReportPdf(state) : await (await import('./pdfReport.js')).buildReportPdf(state);
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(r.blob), download: r.fileName });
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { note(t('Report failed:') + ' ' + e.message); }
    setMaking('');
  }
  /** Fictional demo company from the dummy SEDG questionnaire: company details, ESG form and its ERP export. */
  async function loadDemo() {
    if ((state.records.length || state.company.name) && !window.confirm(t('Load the demo company (Contoh Plastik, fictional)? Your company details and ESG form are replaced; uploaded files stay.'))) return;
    setState(s => Object.assign({}, s, { company: Object.assign({}, s.company, DEMO_COMPANY), esg: Object.assign({}, ESG_DEFAULTS, DEMO_ESG) }));
    const blob = await (await fetch(DEMO_CSV)).blob();
    await addFiles([new File([blob], DEMO_CSV.split('/').pop(), { type: 'text/csv' })]);
  }
  /** Deletes every record and uploaded file; keeps the company details and financing answers. */
  const deleteExtracted = async () => {
    if (!window.confirm(t('Delete all {r} records and {f} uploaded files?\n\nCompany details and financing answers are kept. This cannot be undone.', { r: state.records.length, f: state.files.length }))) return;
    for (const f of state.files) await deleteFile(f.id);
    setState(s => Object.assign({}, s, { files: [], records: [], seq: 0, exportedAt: null }));
    setNotices([]);
  };
  const resetAll = async () => {
    if (!window.confirm(t('Delete every record and file stored in this browser?'))) return;
    for (const f of state.files) await deleteFile(f.id);
    await deleteFile('questionnaire');
    setState(EMPTY);
  };

  const fileOf = id => state.files.find(f => f.id === id) || {};
  const months = Array.from(new Set(state.records.filter(r => r.period && r.status !== 'excluded').map(r => r.period))).sort();
  const monthKg = months.map(m => state.records.filter(r => r.period === m && r.status !== 'excluded').reduce((a, r) => a + kgCO2e(r, co.region), 0));
  const maxKg = Math.max(1, ...monthKg);
  const steps = guideSteps(state, sum, sedg);
  const goStep = s => {
    if (s.id === 'company') {
      const el = companyRef.current;
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); const i = el.querySelector('input'); if (i) i.focus({ preventScroll: true }); }
      return;
    }
    if (s.id === 'download') { if (state.records.length) exportPack(); else { setTab('data'); note(t('Upload at least one document before downloading the pack.')); } return; }
    setTab(s.tab);
  };
  const hideGuide = hidden => { setShowGuide(!hidden); try { localStorage.setItem('aethera-guide', hidden ? 'hidden' : 'shown'); } catch { /* not remembered */ } };

  return (
    <LangContext.Provider value={lang}>
    <div className="relative z-10 pt-[73px]">

      <main className="max-w-[1440px] mx-auto px-6 py-8 grid lg:grid-cols-[1fr_340px] gap-6">
        <div className="space-y-6 min-w-0">
          <section>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><div className="font-mono text-xs font-bold tracking-wider text-emerald-700 mb-1">// FREE SME ESG DESK</div><h1 className="font-display text-3xl font-semibold text-neutral-900">{t('ESG data without typing')}</h1>
                <p className="text-neutral-600 mt-1">{t("Drop in your bills, receipts and ERP exports. We read them, you check them. Then get your SEDG Basic ESG report, a carbon footprint, green financing matches - and answer your buyers' ESG questionnaires from the same data.")}</p></div>
              <div className="flex items-center gap-2">
                {!showGuide && <button onClick={() => hideGuide(false)} className="text-sm font-semibold text-neutral-600 hover:text-neutral-900 underline">{t('Show the guide')}</button>}
                <div className="flex rounded-md border border-neutral-300 overflow-hidden" role="group" aria-label="Language / Bahasa">
                  {LANGS.map(([id, short, full]) => (
                    <button key={id} onClick={() => setLang(id)} title={full} aria-pressed={lang === id}
                      className={'px-2.5 py-1 text-xs font-bold ' + (lang === id ? 'bg-neutral-900 text-white' : 'bg-white text-neutral-600 hover:bg-neutral-50')}>{short}</button>))}
                </div>
                <button onClick={loadDemo} className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 rounded-md px-3 py-1.5"><PlayCircle className="w-4 h-4" />{t('Try the demo company')}</button>
              </div>
            </div>
          </section>

          {showGuide && <Guide steps={steps} onGo={goStep} onHide={() => hideGuide(true)} />}

          <section ref={companyRef} className="bg-white border border-neutral-200 rounded-xl p-5 scroll-mt-24">
            <div className="flex items-center gap-2 mb-3"><Building2 className="w-4 h-4 text-emerald-700" /><h2 className="font-semibold">{t('Company')}</h2></div>
            <div className="grid sm:grid-cols-5 gap-3">
              <div className="sm:col-span-2"><label className={label}>{t('Company name')}</label><input className={input} value={co.name} onChange={e => setCo({ name: e.target.value })} placeholder={t('e.g. Syarikat Maju Sdn Bhd')} /></div>
              <div><label className={label}>{t('Reporting year')}</label><input className={input} value={co.year} onChange={e => setCo({ year: e.target.value })} /></div>
              <div><label className={label}>{t('Grid region')}</label>
                <select className={input} value={co.region} onChange={e => setCo({ region: e.target.value })}>{Object.entries(GRID).map(([k, g]) => <option key={k} value={k}>{t(g.label)}</option>)}</select></div>
              <div><label className={label}>{t('Employees')}</label><input className={input} value={co.employees} onChange={e => setCo({ employees: e.target.value })} placeholder={t('optional')} /></div>
              <div className="sm:col-span-2"><label className={label}>{t('Sector')}</label><input className={input} value={co.sector} onChange={e => setCo({ sector: e.target.value })} placeholder={t('e.g. Food manufacturing')} /></div>
            </div>
          </section>

          <nav className="flex flex-wrap gap-1 border-b border-neutral-200">{TABS.map(([id, l, Icon]) => (
            <button key={id} onClick={() => setTab(id)} className={'inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold border-b-2 -mb-px ' + (tab === id ? 'border-emerald-600 text-emerald-800' : 'border-transparent text-neutral-500 hover:text-neutral-800')}>
              <Icon className="w-4 h-4" />{t(l)}{id === 'questionnaire' && state.questionnaire ? <span className="ml-1 text-[10px] bg-emerald-100 text-emerald-800 rounded-full px-1.5">1</span> : null}</button>))}</nav>

          {(busy.length > 0 || notices.length > 0) && (
            <div className="space-y-2">
              {progress.total > 1 && <div className="text-sm font-medium text-neutral-700">{t('Reading {n} of {total} files…', { n: Math.min(progress.done + 1, progress.total), total: progress.total })}
                <div className="h-1.5 bg-neutral-200 rounded mt-1"><div className="h-1.5 bg-emerald-500 rounded transition-all" style={{ width: (progress.done / progress.total) * 100 + '%' }} /></div></div>}
              {busy.map(b => <div key={b.key} className="flex items-center gap-2 text-sm bg-white border border-neutral-200 rounded-md px-3 py-2"><Loader2 className="w-4 h-4 animate-spin text-emerald-700" />{b.name} - {b.msg}</div>)}
              {notices.length > 0 && <div className="flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-md px-3 py-2"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <ul className="flex-1 space-y-0.5">{notices.map((n, i) => <li key={i}>{n}</li>)}</ul><button className="underline" onClick={() => setNotices([])}>{t('Dismiss')}</button></div>}
            </div>
          )}

          {tab === 'esg' && <EsgForm state={state} setEsg={setEsg} />}
          {tab === 'questionnaire' && <Questionnaire state={state} setState={setState} esg={esg} note={note} onOpenFile={openFile}
            pathOf={Object.fromEntries(state.files.map(f => [f.id, evidencePath(f, state.records.find(r => r.fileId === f.id))]))} />}
          {tab === 'finance' && <Finance profile={state.profile} region={co.region} onChange={profile => setState(s => Object.assign({}, s, { profile }))} />}

          {tab === 'data' && <>
          <section
            onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={e => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}
            onClick={() => pick.current.click()}
            className={'cursor-pointer border-2 border-dashed rounded-xl p-8 text-center transition ' + (drag ? 'border-emerald-500 bg-emerald-50' : 'border-neutral-300 bg-white hover:border-emerald-400')}>
            <input ref={pick} type="file" multiple hidden accept="image/*,application/pdf,.pdf,.xlsx,.xls,.csv,.zip" onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
            <Upload className="w-8 h-8 mx-auto text-emerald-700" />
            <div className="font-semibold mt-2">{t('Drop all your receipts, bills and ERP exports here - as many as you like, or one .zip')}</div>
            <div className="text-sm text-neutral-500">{t('or click to choose several files (Ctrl / Shift + click)')}</div>
            <div className="text-sm text-neutral-500 mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1"><ImageIcon className="w-3.5 h-3.5" />{t('Photos of fuel / LPG receipts')}</span>
              <span className="inline-flex items-center gap-1"><FileText className="w-3.5 h-3.5" />{t('PDF bills (TNB, Ranhill SAJ, Gas Malaysia…)')}</span>
              <span className="inline-flex items-center gap-1"><Sheet className="w-3.5 h-3.5" />{t('ERP / accounting exports (Excel, CSV)')}</span>
            </div>
          </section>


          <section className="bg-white border border-neutral-200 rounded-xl">
            <div className="px-5 py-4 flex items-center justify-between border-b border-neutral-200">
              <div><h2 className="font-semibold">{t('Records')}</h2><p className="text-xs text-neutral-500">{t('{r} records from {f} files · stored in this browser only', { r: state.records.length, f: state.files.length })}</p></div>
              <div className="flex items-center gap-2">
                {sum.review > 0 && <span className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1">{t('{n} to check', { n: sum.review })}</span>}
                {(state.records.length > 0 || state.files.length > 0) && (
                  <button onClick={deleteExtracted} disabled={busy.length > 0} title={t('Delete every record and uploaded file')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 border border-red-200 bg-white hover:bg-red-50 rounded-md px-2.5 py-1.5 disabled:opacity-40">
                    <Trash2 className="w-3.5 h-3.5" />{t('Delete all extracted data')}</button>)}
              </div>
            </div>
            {state.records.length === 0 ? <p className="p-8 text-center text-sm text-neutral-500">{t('Nothing yet. Upload a receipt, bill or ERP export above.')}</p> : (
              <div className="overflow-auto max-h-[70vh] overscroll-contain">
                <table className="w-full text-sm min-w-[1060px]">
                  <thead className="sticky top-0 z-10 bg-white shadow-[0_1px_0_#e5e5e5]"><tr className="text-left font-mono text-[10px] uppercase tracking-wider text-neutral-500 border-b border-neutral-200">
                    <th className="px-3 py-2">ID</th><th className="px-2">{t('Status')}</th><th className="px-2">{t('Category')}</th><th className="px-2">{t('Month')}</th><th className="px-2">{t('Quantity')}</th>
                    <th className="px-2">{t('Vendor')}</th><th className="px-2">RM</th><th className="px-2 text-right">kg CO2e</th><th className="px-2">{t('Evidence')}</th><th className="px-2"></th></tr></thead>
                  <tbody>{state.records.map(r => {
                    const c = CATEGORIES[r.category], f = fileOf(r.fileId), st = STATUS[r.status];
                    return (
                      <tr key={r.id} className={'border-b border-neutral-100 align-top ' + (r.status === 'excluded' ? 'opacity-50' : '')}>
                        <td className="px-3 py-2 font-mono text-xs">{r.id}</td>
                        <td className="px-2 py-2"><span className={'text-xs border rounded-full px-2 py-0.5 whitespace-nowrap ' + st[1]}>{t(st[0])}</span></td>
                        <td className="px-2 py-1.5 min-w-44"><select className={input} value={r.category} onChange={e => setRec(r.id, { category: e.target.value, unit: CATEGORIES[e.target.value].unit })}>
                          {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{t(v.label)}</option>)}</select>
                          {r.note && <div className="text-[11px] text-neutral-500 mt-1 leading-snug">{r.note}</div>}</td>
                        <td className="px-2 py-1.5 min-w-[100px]"><input className={input} value={r.period || ''} placeholder={t('YYYY-MM')} onChange={e => setRec(r.id, { period: e.target.value })} /></td>
                        <td className="px-2 py-1.5 min-w-[130px]"><div className="flex items-center gap-1"><input className={input} value={r.quantity ?? ''} placeholder="?" onChange={e => setRec(r.id, { quantity: e.target.value === '' ? null : Number(e.target.value.replace(/,/g, '')) })} /><span className="text-xs text-neutral-500">{c.unit}</span></div></td>
                        <td className="px-2 py-1.5 min-w-32"><input className={input} value={r.vendor || ''} onChange={e => setRec(r.id, { vendor: e.target.value })} /></td>
                        <td className="px-2 py-1.5 min-w-[100px]"><input className={input} value={r.amount_rm ?? ''} onChange={e => setRec(r.id, { amount_rm: e.target.value === '' ? null : Number(e.target.value.replace(/,/g, '')) })} /></td>
                        <td className="px-2 py-2 text-right font-mono text-xs">{c.scope ? (kgCO2e(r, co.region)).toLocaleString('en-MY', { maximumFractionDigits: 1 }) : '-'}</td>
                        <td className="px-2 py-2"><button className="inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline" onClick={() => openFile(r.fileId)} title={f.name}><Eye className="w-3.5 h-3.5" />{f.id}</button></td>
                        <td className="px-2 py-2 whitespace-nowrap">
                          {r.readBy === 'Manual' && <button title={t('Read this file again')} className="px-1.5 py-0.5 text-xs border border-emerald-300 text-emerald-700 rounded hover:bg-emerald-50 mr-1" onClick={() => readAgain(r.fileId)}>{t('Read again')}</button>}
                          {r.status !== 'confirmed' && r.status !== 'excluded' && <button title={t('Confirm')} className="p-1 text-emerald-700 hover:bg-emerald-50 rounded" onClick={() => setRec(r.id, { status: 'confirmed' })}><CheckCircle2 className="w-4 h-4" /></button>}
                          {r.status !== 'excluded' ? <button title={t('Exclude from totals')} className="p-1 text-neutral-500 hover:bg-neutral-100 rounded" onClick={() => setRec(r.id, { status: 'excluded' })}><Ban className="w-4 h-4" /></button>
                            : <button title={t('Include again')} className="p-1 text-neutral-500 hover:bg-neutral-100 rounded text-xs" onClick={() => setRec(r.id, { status: 'review' })}>{t('undo')}</button>}
                          <button title={t('Delete record')} className="p-1 text-red-600 hover:bg-red-50 rounded" onClick={() => removeRec(r.id)}><Trash2 className="w-4 h-4" /></button>
                        </td>
                      </tr>);
                  })}</tbody>
                </table>
              </div>)}
            {state.files.length > 0 && (
              <details className="px-5 py-3 border-t border-neutral-200 text-sm">
                <summary className="cursor-pointer text-neutral-600">{t('Uploaded files ({n})', { n: state.files.length })}</summary>
                <ul className="mt-2 space-y-1">{state.files.map(f => (
                  <li key={f.id} className="flex items-center gap-2"><span className="font-mono text-xs w-12">{f.id}</span><span className="flex-1 truncate">{f.name}</span>
                    <span className="text-xs text-neutral-400">{t('{n} records', { n: state.records.filter(r => r.fileId === f.id).length })}</span>
                    <button className="text-xs text-emerald-700 hover:underline" onClick={() => openFile(f.id)}>{t('Open')}</button>
                    <button className="text-xs text-red-600 hover:underline" onClick={() => removeFile(f.id)}>{t('Delete')}</button></li>))}</ul>
              </details>)}
          </section>

          </>}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 self-start">
          <div className="bg-neutral-950 text-white rounded-xl p-5">
            <div className="font-mono text-[11px] font-bold tracking-wider text-emerald-400">{t('RUNNING TOTAL')} · {co.year}</div>
            <div className="mt-2 flex items-baseline gap-2"><span className="font-display text-4xl font-semibold">{t2(sum.total + esg.data.refrigerant_t.value * 1000)}</span><span className="text-neutral-400">t CO₂e</span></div>
            {[[t(esg.data.refrigerant_t.value ? 'Scope 1 - fuel & refrigerant' : 'Scope 1 - fuel'), sum.s1 + esg.data.refrigerant_t.value * 1000, Flame], [t('Scope 2 - electricity'), sum.s2, Zap]].map(([l, v, Icon]) => (
              <div key={l} className="mt-3">
                <div className="flex justify-between text-sm"><span className="inline-flex items-center gap-1.5"><Icon className="w-3.5 h-3.5 text-emerald-400" />{l}</span><span className="font-mono">{t2(v)} t</span></div>
                <div className="h-1.5 bg-neutral-800 rounded mt-1"><div className="h-1.5 bg-emerald-500 rounded" style={{ width: (sum.total ? (v / (sum.total + esg.data.refrigerant_t.value * 1000)) * 100 : 0) + '%' }} /></div>
              </div>))}
            {months.length > 0 && (
              <div className="mt-5">
                <div className="font-mono text-[10px] tracking-wider text-neutral-400 mb-2">{t('BY MONTH')} (kg CO₂e)</div>
                <div className="flex items-end gap-1 h-20">{months.map((m, i) => (
                  <div key={m} className="flex-1 flex flex-col items-center gap-1" title={m + ': ' + Math.round(monthKg[i]) + ' kg'}>
                    <div className="w-full bg-emerald-500 rounded-t" style={{ height: Math.max(2, (monthKg[i] / maxKg) * 64) + 'px' }} />
                    <span className="text-[9px] text-neutral-500">{m.slice(5)}</span></div>))}</div>
              </div>)}
          </div>

          <div className="bg-white border border-neutral-200 rounded-xl p-5">
            <div className="flex items-baseline justify-between"><h3 className="font-semibold">SEDG Basic</h3>
              <span className="font-mono text-sm font-bold text-emerald-700">{sedg.filter(d => d.status === 'complete').length} / 16</span></div>
            <div className="h-1.5 bg-neutral-100 rounded mt-2"><div className="h-1.5 bg-emerald-500 rounded" style={{ width: (sedg.filter(d => d.status === 'complete').length / 16 * 100) + '%' }} /></div>
            <ul className="mt-3 space-y-1">{sedg.map(d => (
              <li key={d.id} className="flex items-start gap-2 text-xs" title={d.status === 'complete' ? d.text : t('Missing:') + ' ' + d.missing.map(m => t(m)).join(', ')}>
                {d.status === 'complete' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-px" /> : d.status === 'partial' ? <CircleDot className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-px" /> : <Circle className="w-3.5 h-3.5 text-neutral-300 shrink-0 mt-px" />}
                <span className="font-mono font-bold w-8 shrink-0">{d.id}</span><span className={'flex-1 ' + (d.status === 'complete' ? 'text-neutral-700' : 'text-neutral-500')}>{t(d.title)}</span></li>))}</ul>
            {sedg.some(d => d.status !== 'complete') && <button onClick={() => setTab('esg')} className="mt-3 text-xs text-emerald-700 underline">{t('Complete the ESG form')}</button>}
          </div>

          <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
            <h3 className="font-semibold">{t('Reports & audit pack')}</h3>
            <p className="text-sm text-neutral-600">{t('The ESG report (SEDG Basic) and GHG inventory as PDF, a workbook linking every figure to its receipt, your receipts sorted by scope and month, and the answered questionnaire - in one zip.')}</p>
            {lang === 'ms' && <p className="text-xs text-neutral-500">{t('Reports and files are produced in English, as SEDG, buyers and banks expect.')}</p>}
            {sum.review > 0 && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">{t('{n} record(s) still marked "Check". They are included; confirm or fix them first for a clean pack.', { n: sum.review })}</p>}
            <button disabled={!state.records.length || exporting} onClick={exportPack} className="w-full inline-flex justify-center items-center gap-2 bg-neutral-950 text-white rounded-md py-2.5 text-sm font-semibold disabled:opacity-40">
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}{t('Download ESG pack (.zip)')}</button>
            <button disabled={!!making} onClick={() => downloadReport('esg')} className="w-full inline-flex justify-center items-center gap-2 border border-emerald-600 text-emerald-800 rounded-md py-2.5 text-sm font-semibold disabled:opacity-40">{making === 'esg' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}{t('ESG report - SEDG Basic (PDF)')}</button>
            <button disabled={!state.records.length || !!making} onClick={() => downloadReport('ghg')} className="w-full inline-flex justify-center items-center gap-2 border border-neutral-300 rounded-md py-2.5 text-sm font-semibold disabled:opacity-40">{making === 'ghg' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}{t('GHG inventory (PDF)')}</button>
          </div>

          <div className="text-xs text-neutral-500 space-y-1 px-1">
            <p>{t('Factors:')} {GRID_SOURCE}; {FUEL_SOURCE}.</p>
            <p>{t('Your files stay in this browser. Photos and PDFs are sent to the reader only to extract the figures and are not stored.')}</p>
            <button className="underline" onClick={resetAll}>{t('Clear everything (including company details)')}</button>
          </div>
        </aside>
      </main>
    </div>
    </LangContext.Provider>
  );
}
