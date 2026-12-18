import React, { useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, CheckCircle2, Download, Loader2, Sparkles, Upload, RotateCcw, AlertTriangle, BookOpen, Eye, Trash2, Eraser } from 'lucide-react';
import { parseQuestionnaire, proposeAnswers, aiMapQuestions, fillQuestionnaire, norm } from './questionnaire.js';
import { FIELD_LIST } from './esg.js';
import { saveFile, getFile, deleteFile } from './db.js';
import { useT, Rich } from './i18n.jsx';

const input = 'w-full bg-white border border-neutral-300 rounded-md px-2 py-1 text-sm focus:outline-none focus:border-emerald-500';
const ST = {
  approved: ['Approved', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  filled: ['Drafted', 'bg-sky-50 text-sky-700 border-sky-200'],
  missing: ['Needs input', 'bg-red-50 text-red-700 border-red-200'],
  formula: ['Calculated', 'bg-neutral-100 text-neutral-600 border-neutral-200']
};
const QK = 'questionnaire';   // IndexedDB key of the buyer's original file

/** Buyer questionnaire: upload -> drafted answers with evidence -> approve -> download the buyer's own file, filled in. */
export default function Questionnaire({ state, setState, esg, pathOf, onOpenFile, note }) {
  const t = useT();
  const q = state.questionnaire;
  const [busy, setBusy] = useState('');
  const pick = useRef(null);
  const fields = FIELD_LIST(esg).map(f => Object.assign({}, f, { label: t(f.label) })).sort((a, b) => a.label.localeCompare(b.label));
  const answers = useMemo(() => q ? proposeAnswers(q.parsed, esg, state.library || {}, q.aiMap || {}, q.answers || []) : [], [q, esg, state.library]);
  const setQ = patch => setState(s => Object.assign({}, s, { questionnaire: Object.assign({}, s.questionnaire, patch) }));
  const setRow = (row, patch) => setQ({ answers: answers.map(a => a.row === row ? Object.assign({}, a, patch) : a) });

  async function upload(file) {
    if (!file) return;
    setBusy(t('Reading the questionnaire…'));
    try {
      const parsed = await parseQuestionnaire(await file.arrayBuffer());
      await saveFile(QK, file);
      setState(s => Object.assign({}, s, { questionnaire: { name: file.name, type: file.type, parsed, answers: [], aiMap: {}, addedAt: new Date().toISOString() } }));
      const unknown = parsed.items.length - proposeAnswers(parsed, esg, state.library || {}).filter(a => a.field).length;
      if (unknown > 0) {
        setBusy(t('Matching {n} unfamiliar question(s) with AI…', { n: unknown }));
        try { const aiMap = await aiMapQuestions(parsed, esg); setState(s => Object.assign({}, s, { questionnaire: Object.assign({}, s.questionnaire, { aiMap }) })); }
        catch (e) { note(t('AI matching skipped:') + ' ' + e.message + ' ' + t('Pick the data point for those questions yourself.')); }
      }
    } catch (e) { note(file.name + ': ' + e.message); }
    setBusy('');
  }
  const approve = list => {
    const rows = new Set(list.map(a => a.row));
    const lib = Object.assign({}, state.library || {});
    list.forEach(a => { lib[norm(a.question)] = { answer: a.answer, field: a.field, at: new Date().toISOString() }; });
    setState(s => Object.assign({}, s, { library: lib, questionnaire: Object.assign({}, s.questionnaire, { answers: answers.map(a => rows.has(a.row) ? Object.assign({}, a, { status: 'approved' }) : a) }) }));
  };
  // Blank answers: the cell is left empty in the filled file; the approved answer is dropped from the library too.
  const CLEARED = { edited: true, answer: '', display: '', status: 'missing', source: 'Cleared by you', quality: null, files: [], field: null, by: null, conv: null, picked: false };
  const clear = list => {
    const rows = new Set(list.map(a => a.row)), keys = new Set(list.map(a => norm(a.question)));
    const lib = Object.fromEntries(Object.entries(state.library || {}).filter(([k]) => !keys.has(k)));
    setState(s => Object.assign({}, s, { library: lib, questionnaire: Object.assign({}, s.questionnaire, { answers: answers.map(a => rows.has(a.row) ? Object.assign({}, a, CLEARED) : a) }) }));
  };
  const clearAll = () => {
    const list = answers.filter(a => a.status !== 'formula' && (a.answer !== null && a.answer !== '' || a.field));
    if (!list.length || !window.confirm(t('Clear {n} answers in "{name}"?\n\nThey are also removed from the answer library. Use the reset arrow on a row to get the automatic answer back.', { n: list.length, name: q.name }))) return;
    clear(list);
  };
  const redoAll = () => {
    if (!window.confirm(t('Throw away every typed, picked and cleared answer and draft them again from your data?'))) return;
    setQ({ answers: [] });
  };
  async function removeQuestionnaire() {
    if (!window.confirm(t('Remove "{name}" and all its answers from this browser?\n\nThe answer library ({n} approved answers) is kept for the next questionnaire.', { name: q.name, n: Object.keys(state.library || {}).length }))) return;
    await deleteFile(QK);
    setState(s => Object.assign({}, s, { questionnaire: null }));
  }
  const clearLibrary = () => {
    if (!window.confirm(t('Delete all {n} approved answers kept for future questionnaires?', { n: Object.keys(state.library || {}).length }))) return;
    setState(s => Object.assign({}, s, { library: {} }));
  };
  async function download() {
    setBusy(t('Filling in the questionnaire…'));
    try {
      const buf = await (await getFile(QK)).arrayBuffer();
      const out = await fillQuestionnaire(buf, q.parsed, answers, pathOf);
      const name = q.name.replace(/\.xlsx?$/i, '') + ' - answered by ' + (state.company.name || 'us') + '.xlsx';
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([out])), download: name });
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { note(t('Could not fill the questionnaire:') + ' ' + e.message); }
    setBusy('');
  }

  const count = s => answers.filter(a => a.status === s).length;
  const tiers = Array.from(new Set(answers.map(a => a.tier).filter(Boolean)));
  const [tier, setTier] = useState('');
  const shown = answers.filter(a => !tier || a.tier === tier);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-neutral-200 rounded-xl p-5">
        <div className="flex items-center gap-2"><FileSpreadsheet className="w-4 h-4 text-emerald-700" /><h3 className="font-semibold">{t("Answer a buyer's ESG questionnaire")}</h3></div>
        <p className="text-sm text-neutral-600 mt-1"><Rich text={t('Upload the Excel questionnaire your customer or bank sent. Each question is matched to your data, answered with the evidence behind it, and flagged if something is missing. You approve the answers, then download **their own file**, filled in.')} /></p>
        <input ref={pick} type="file" hidden accept=".xlsx" onChange={ev => { upload(ev.target.files[0]); ev.target.value = ''; }} />
        <div className="flex flex-wrap gap-2 mt-3">
          <button onClick={() => pick.current.click()} disabled={!!busy} className="inline-flex items-center gap-2 bg-neutral-950 text-white rounded-md px-3 py-2 text-sm font-semibold disabled:opacity-40">
            <Upload className="w-4 h-4" />{q ? t('Upload another questionnaire') : t('Upload questionnaire (.xlsx)')}</button>
          {q && <button onClick={download} disabled={!!busy} className="inline-flex items-center gap-2 border border-emerald-600 text-emerald-800 rounded-md px-3 py-2 text-sm font-semibold disabled:opacity-40">
            <Download className="w-4 h-4" />{t('Download filled questionnaire')}</button>}
          {q && <button onClick={removeQuestionnaire} disabled={!!busy} className="inline-flex items-center gap-2 border border-red-300 text-red-700 hover:bg-red-50 rounded-md px-3 py-2 text-sm font-semibold disabled:opacity-40">
            <Trash2 className="w-4 h-4" />{t('Remove questionnaire')}</button>}
        </div>
        {busy && <p className="text-sm text-neutral-600 mt-2 inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin text-emerald-700" />{busy}</p>}
        {Object.keys(state.library || {}).length > 0 && <p className="text-xs text-neutral-500 mt-2 inline-flex items-center gap-1"><BookOpen className="w-3.5 h-3.5" />{t('Answer library: {n} approved answers kept for the next questionnaire.', { n: Object.keys(state.library).length })}
          <button onClick={clearLibrary} className="ml-1 text-red-700 hover:underline">{t('Clear library')}</button></p>}
      </div>

      {q && (
        <div className="bg-white border border-neutral-200 rounded-xl">
          <div className="px-5 py-4 border-b border-neutral-200 flex flex-wrap items-center gap-3 justify-between">
            <div><h3 className="font-semibold">{q.name}</h3>
              <p className="text-xs text-neutral-500">{t('Sheet "{sheet}" · {n} questions · {a} approved · {d} drafted · {c} calculated by the file ·', { sheet: q.parsed.sheet, n: answers.length, a: count('approved'), d: count('filled'), c: count('formula') })} <span className={count('missing') ? 'text-red-700 font-semibold' : ''}>{t('{n} need input', { n: count('missing') })}</span></p></div>
            <div className="flex items-center gap-2">
              {tiers.length > 1 && <select className={input + ' w-auto'} value={tier} onChange={e => setTier(e.target.value)}><option value="">{t('All tiers')}</option>{tiers.map(t => <option key={t}>{t}</option>)}</select>}
              {count('filled') > 0 && <button onClick={() => approve(answers.filter(a => a.status === 'filled'))} className="inline-flex items-center gap-1.5 text-sm font-semibold bg-emerald-700 text-white rounded-md px-3 py-1.5">
                <CheckCircle2 className="w-4 h-4" />{t('Approve all {n} drafted', { n: count('filled') })}</button>}
              <button onClick={clearAll} className="inline-flex items-center gap-1.5 text-sm font-semibold border border-neutral-300 text-neutral-700 hover:bg-neutral-50 rounded-md px-3 py-1.5">
                <Eraser className="w-4 h-4" />{t('Clear all answers')}</button>
              {answers.some(a => a.edited || a.picked) && <button onClick={redoAll} className="inline-flex items-center gap-1.5 text-sm font-semibold border border-neutral-300 text-neutral-700 hover:bg-neutral-50 rounded-md px-3 py-1.5">
                <RotateCcw className="w-4 h-4" />{t('Redo automatic answers')}</button>}
            </div>
          </div>
          {count('missing') > 0 && <div className="mx-5 mt-3 flex items-start gap-2 text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-md px-3 py-2"><AlertTriangle className="w-4 h-4 shrink-0" />
            {t('Questions marked "Needs input": add the data (upload the document or fill the ESG form) and the answer appears, or type the answer yourself.')}</div>}
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[1000px]">
              <thead><tr className="text-left font-mono text-[10px] uppercase tracking-wider text-neutral-500 border-b border-neutral-200">
                <th className="px-3 py-2 w-12">{t('No.')}</th><th className="px-2">{t('Question')}</th><th className="px-2 w-60">{t('Answer')}</th><th className="px-2 w-72">{t('From')}</th><th className="px-2 w-28">{t('Status')}</th></tr></thead>
              <tbody>{shown.map(a => (
                <tr key={a.row} className="border-b border-neutral-100 align-top">
                  <td className="px-3 py-2 font-mono text-xs">{a.qno}</td>
                  <td className="px-2 py-2"><div>{a.question}</div><div className="text-[11px] text-neutral-500">{[a.section, a.tier, a.ref, a.unit && t('unit:') + ' ' + a.unit].filter(Boolean).join(' · ')}</div></td>
                  <td className="px-2 py-1.5">
                    {a.status === 'formula' ? <span className="text-xs text-neutral-600">{a.display}</span> :
                      <input className={input + (a.status === 'missing' ? ' border-red-300 bg-red-50/40' : '')} value={a.edited ? String(a.answer ?? '') : a.display} placeholder={t('type the answer')}
                        onChange={e => { const v = e.target.value, n = Number(v.replace(/,/g, '')); setRow(a.row, { edited: true, answer: v !== '' && Number.isFinite(n) && !/%/.test(v) ? n : v, display: v, status: v ? 'filled' : 'missing', source: 'Typed by you', quality: 'declared', files: [] }); }} />}
                    {a.conv && <div className="text-[11px] text-neutral-500">{a.conv}</div>}
                  </td>
                  <td className="px-2 py-1.5 text-xs">
                    <select className={input + ' text-xs'} value={a.field || ''} onChange={e => setRow(a.row, { picked: !!e.target.value, field: e.target.value || null, edited: false })}>
                      <option value="">{t('- not matched -')}</option>{fields.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
                    <div className="text-neutral-500 mt-0.5">{a.by && <span className="inline-flex items-center gap-0.5 mr-1">{a.by === 'AI' && <Sparkles className="w-3 h-3" />}{t('matched by {by}', { by: t(a.by) })}</span>}
                      {a.quality && <span className="mr-1">· {t(a.quality)}</span>}{t(a.source)}</div>
                    {(a.files || []).length > 0 && <div className="flex flex-wrap gap-1 mt-0.5">{a.files.slice(0, 6).map(f => <button key={f} onClick={() => onOpenFile(f)} className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline"><Eye className="w-3 h-3" />{f}</button>)}{a.files.length > 6 && <span>+{a.files.length - 6}</span>}</div>}
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    <span className={'text-xs border rounded-full px-2 py-0.5 ' + ST[a.status][1]}>{t(ST[a.status][0])}</span>
                    <div className="mt-1 flex gap-1">
                      {a.status === 'filled' && <button title={t('Approve')} onClick={() => approve([a])} className="p-1 text-emerald-700 hover:bg-emerald-50 rounded"><CheckCircle2 className="w-4 h-4" /></button>}
                      {(a.edited || a.picked) && <button title={t('Back to the automatic answer')} onClick={() => setRow(a.row, { edited: false, picked: false, status: 'filled' })} className="p-1 text-neutral-500 hover:bg-neutral-100 rounded"><RotateCcw className="w-4 h-4" /></button>}
                      {a.status !== 'formula' && (a.display || a.field) && <button title={t('Clear this answer')} onClick={() => clear([a])} className="p-1 text-red-600 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4" /></button>}
                    </div>
                  </td>
                </tr>))}</tbody>
            </table>
          </div>
        </div>)}
    </div>
  );
}
