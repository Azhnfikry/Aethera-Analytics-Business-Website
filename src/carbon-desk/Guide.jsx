// "Where am I, what next?" - five steps from an empty desk to a downloaded ESG pack, worked out from the data,
// plus two optional steps. Each step opens the place where the work is done.
import React from 'react';
import { CheckCircle2, Circle, ArrowRight, X, Building2, Upload, ListChecks, ClipboardList, Download, FileSpreadsheet, Landmark } from 'lucide-react';
import { useT, Rich } from './i18n.jsx';

export function guideSteps(state, sum, sedg) {
  const co = state.company;
  const complete = sedg.filter(d => d.status === 'complete').length;
  const missing = sedg.filter(d => d.status !== 'complete').flatMap(d => d.missing);
  return [
    { id: 'company', icon: Building2, title: 'Company details', done: !!(co.name && co.year && co.employees),
      text: 'Fill in the company name, reporting year and number of employees above. The grid region sets the electricity emission factor.',
      action: 'Go to company details' },
    { id: 'upload', icon: Upload, title: 'Upload documents', tab: 'data', done: state.files.length > 0,
      text: 'Drop in a year of electricity and water bills, fuel receipts and your accounting or ERP export. A .zip of everything works too. Every file is kept as evidence.',
      action: 'Go to Documents' },
    { id: 'check', icon: ListChecks, title: 'Check the records', tab: 'data', done: state.records.length > 0 && sum.review === 0,
      text: 'Look at the rows marked **Check**: fix the quantity or month, then tick to confirm. Exclude anything that is not your company\'s.',
      detail: sum.review ? ['{n} record(s) still to check.', { n: sum.review }] : null,
      action: 'Go to Records' },
    { id: 'esg', icon: ClipboardList, title: 'Complete the ESG form', tab: 'esg', done: complete === sedg.length && sedg.length > 0,
      text: 'People, safety, governance, waste and materials: the figures that are not on any bill. About 10 minutes with your HR list, payroll and SSM profile.',
      detail: ['{n} of 16 SEDG Basic disclosures complete.', { n: complete }],
      missing: Array.from(new Set(missing)),
      action: 'Go to ESG form' },
    { id: 'download', icon: Download, title: 'Download your ESG pack', done: !!state.exportedAt, needsRecords: true,
      text: 'One .zip with the ESG report, the GHG inventory, the workbook and all your receipts sorted by scope and month. Keep it safe: it is also your backup.',
      action: 'Download ESG pack (.zip)' },
    { id: 'questionnaire', icon: FileSpreadsheet, title: 'Answer a buyer questionnaire', tab: 'questionnaire', optional: true, done: !!state.questionnaire,
      text: 'Only if a customer or bank sent you an ESG questionnaire. Upload their Excel file, approve the drafted answers and download it filled in.',
      action: 'Go to Buyer questionnaire' },
    { id: 'finance', icon: Landmark, title: 'Check green financing', tab: 'finance', optional: true, done: (state.profile.plans || []).length > 0,
      text: 'Answer four questions and tick your plans to see which Malaysian green loans and tax incentives may fit.',
      action: 'Go to Green financing' }
  ];
}

export default function Guide({ steps, onGo, onHide }) {
  const t = useT();
  const main = steps.filter(s => !s.optional), extra = steps.filter(s => s.optional);
  const doneN = main.filter(s => s.done).length;
  const next = main.find(s => !s.done);
  const Pill = ({ s, n }) => (
    <button onClick={() => onGo(s)} title={t(s.text).replace(/\*\*/g, '')}
      className={'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition ' +
        (s === next ? 'bg-emerald-700 border-emerald-700 text-white' : s.done ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100' : 'bg-white border-neutral-300 text-neutral-600 hover:border-emerald-400')}>
      {s.done ? <CheckCircle2 className="w-3.5 h-3.5" /> : n ? <span className="font-mono">{n}</span> : <Circle className="w-3.5 h-3.5" />}
      {t(s.title)}</button>);

  return (
    <section className="bg-white border border-emerald-200 rounded-xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] font-bold tracking-wider text-emerald-700 uppercase">{t('Getting started')} · {t('{done} of {total} steps done', { done: doneN, total: main.length })}</div>
          <h2 className="font-semibold text-neutral-900 mt-0.5">{next ? t('Next: {step}', { step: t(next.title) }) : t('All steps done')}</h2>
        </div>
        <button onClick={onHide} title={t('Hide the guide')} className="p-1 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 rounded"><X className="w-4 h-4" /></button>
      </div>

      <div className="h-1.5 bg-neutral-100 rounded mt-3"><div className="h-1.5 bg-emerald-500 rounded transition-all" style={{ width: (doneN / main.length) * 100 + '%' }} /></div>

      <div className="flex flex-wrap items-center gap-1.5 mt-3">
        {main.map((s, i) => <React.Fragment key={s.id}>{i > 0 && <ArrowRight className="w-3 h-3 text-neutral-300" />}<Pill s={s} n={i + 1} /></React.Fragment>)}
        <span className="text-xs text-neutral-400 ml-2">{t('Optional:')}</span>
        {extra.map(s => <Pill key={s.id} s={s} />)}
      </div>

      {next ? (
        <div className="mt-4 rounded-lg bg-emerald-50 border border-emerald-200 p-4 flex flex-wrap items-start gap-4">
          <next.icon className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-[240px] text-sm text-emerald-950">
            <p><Rich text={t(next.text)} /></p>
            {next.detail && <p className="mt-1 font-semibold">{t(next.detail[0], next.detail[1])}</p>}
            {next.missing && next.missing.length > 0 && <p className="mt-1 text-xs text-emerald-900/80">{t('Still missing:')} {next.missing.slice(0, 5).map(m => t(m)).join(', ')}{next.missing.length > 5 ? ' ' + t('and {n} more', { n: next.missing.length - 5 }) : ''}.</p>}
          </div>
          <button onClick={() => onGo(next)} className="inline-flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md px-3 py-2 text-sm font-semibold">
            {t(next.action)}<ArrowRight className="w-4 h-4" /></button>
        </div>
      ) : (
        <p className="mt-4 text-sm text-neutral-600">{t('Your ESG pack has been downloaded. Download it again after any change, and keep the latest copy as your backup.')}</p>
      )}
    </section>
  );
}
