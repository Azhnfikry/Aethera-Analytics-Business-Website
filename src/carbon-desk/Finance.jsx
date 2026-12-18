// Green financing & tax incentives - same section and programme list as the website's Free SME Tool
// (src/financing.ts is copied unchanged from the website's src/sme/financing.ts).
import React from 'react';
import { Landmark, CheckCircle2, HelpCircle, ExternalLink } from 'lucide-react';
import { PLAN_OPTIONS, PROGRAMMES, PROGRAMMES_CHECKED } from './financing.ts';
import { useT } from './i18n.jsx';

export const DEFAULT_PROFILE = { isSme: 'yes', malaysianOwned: 'yes', taxable: 'yes', listed: 'no', plans: [] };
export const matchProgrammes = (profile, region) => PROGRAMMES.map(p => Object.assign({ programme: p }, p.assess(profile, region)));

const label = 'block font-mono text-[10px] font-bold text-neutral-600 tracking-wider uppercase mb-1.5';

function Question({ text, value, onChange }) {
  const t = useT();
  return (
    <div>
      <span className={label}>{t(text)}</span>
      <div className="flex rounded-md border border-neutral-300 overflow-hidden">
        {['yes', 'no', 'unsure'].map(a => (
          <button key={a} type="button" onClick={() => onChange(a)}
            className={'flex-1 py-2 text-xs font-semibold capitalize cursor-pointer transition-colors ' + (value === a ? 'bg-neutral-900 text-white' : 'bg-white text-neutral-600 hover:bg-neutral-50')}>
            {t(a === 'unsure' ? 'Not sure' : a === 'yes' ? 'Yes' : 'No')}
          </button>))}
      </div>
    </div>
  );
}

export default function Finance({ profile, region, onChange }) {
  const t = useT();
  const set = patch => onChange(Object.assign({}, profile, patch));
  const toggle = id => set({ plans: profile.plans.includes(id) ? profile.plans.filter(p => p !== id) : profile.plans.concat(id) });
  const shown = matchProgrammes(profile, region).filter(m => m.fit !== 'none');
  return (
    <section className="bg-white border border-neutral-200 rounded-xl p-5 space-y-5">
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0"><Landmark className="w-4 h-4" /></div>
        <div>
          <h2 className="font-display font-bold text-lg text-neutral-900">{t('Green financing & tax incentives')}</h2>
          <p className="text-xs text-neutral-600">{t('Answer a few questions to see which Malaysian programmes may be worth exploring.')}</p>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Question text="Is your business an SME?" value={profile.isSme} onChange={v => set({ isSme: v })} />
        <Question text="At least 60% Malaysian-owned?" value={profile.malaysianOwned} onChange={v => set({ malaysianOwned: v })} />
        <Question text="Does it pay income tax?" value={profile.taxable} onChange={v => set({ taxable: v })} />
        <Question text="Listed on Bursa Malaysia?" value={profile.listed} onChange={v => set({ listed: v })} />
      </div>
      <fieldset>
        <legend className={label}>{t('What are you planning in the next 1-2 years?')}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {PLAN_OPTIONS.map(o => (
            <label key={o.id} className={'flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer text-xs transition-colors ' +
              (profile.plans.includes(o.id) ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-300')}>
              <input type="checkbox" className="mt-0.5 accent-emerald-600" checked={profile.plans.includes(o.id)} onChange={() => toggle(o.id)} />
              <span>{t(o.label)}</span>
            </label>))}
        </div>
      </fieldset>
      {!profile.plans.length ? <p className="text-xs text-neutral-500">{t('Tick at least one plan above to see matching programmes.')}</p> : (
        <div className="space-y-3">
          {!shown.length && <p className="text-sm text-neutral-600 bg-neutral-50 border border-neutral-200 rounded-lg p-4">{t('None of the programmes we track match these answers. Schemes change often, so it is still worth asking your bank.')}</p>}
          {shown.map(({ programme: p, fit, reason }) => (
            <div key={p.id} className="border border-neutral-200 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><h4 className="font-display font-bold text-sm text-neutral-900">{p.name}</h4><span className="text-[11px] text-neutral-500">{t(p.type)} · {t(p.agency)}</span></div>
                <span className={'flex items-center gap-1 font-mono text-[9px] tracking-[0.2em] uppercase font-bold border px-2.5 py-1 rounded-full whitespace-nowrap ' +
                  (fit === 'explore' ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-amber-800 bg-amber-50 border-amber-200')}>
                  {fit === 'explore' ? <CheckCircle2 className="w-3 h-3" /> : <HelpCircle className="w-3 h-3" />}{t(fit === 'explore' ? 'Worth exploring' : 'Check criteria')}
                </span>
              </div>
              <p className="text-xs text-neutral-700">{t(p.summary)} <span className="text-neutral-500">{t(reason)}</span></p>
              <ul className="space-y-1">{p.points.map(pt => <li key={pt} className="text-[11px] text-neutral-600 flex gap-2"><span className="text-emerald-600">•</span><span>{t(pt)}</span></li>)}</ul>
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-emerald-700 hover:text-emerald-900"><span>{t(p.urlLabel)}</span><ExternalLink className="w-3 h-3" /></a>
            </div>))}
          <p className="text-[11px] text-neutral-500">{t('This is a starting point, not a decision on eligibility. Details were checked against official sources in {date}; allocations, rates and deadlines change, so confirm with the agency or a participating bank before applying.', { date: t(PROGRAMMES_CHECKED) })}</p>
        </div>)}
    </section>
  );
}
