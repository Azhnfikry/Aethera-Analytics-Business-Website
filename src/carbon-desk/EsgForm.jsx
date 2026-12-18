import React from 'react';
import { Users, ShieldCheck, Landmark, Leaf, Plus, Trash2, AlertTriangle, FileSignature, Building2 } from 'lucide-react';
import { ESG_DEFAULTS, checkForm, REFRIGERANTS } from './esg.js';
import { useT, Rich } from './i18n.jsx';

const input = 'w-full bg-white border border-neutral-300 rounded-md px-2.5 py-1.5 text-sm focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15';
const lab = 'block font-mono text-[10px] font-bold text-neutral-600 tracking-wider uppercase mb-1';

/**
 * The short ESG form: everything SEDG Basic needs that is not on a bill or in the ERP
 * (fields and checks from the "Manual Form" sheet of the SEDG Basic data source map).
 */
export default function EsgForm({ state, setEsg }) {
  const t = useT();
  const e = Object.assign({}, ESG_DEFAULTS, state.esg || {});
  const issues = checkForm(state);
  const issue = k => (issues.find(([f]) => f === k) || [])[1];
  const set = (k, v) => setEsg({ [k]: v });
  const F = ({ k, l, hint, type = 'text', ph, span = 1 }) => (
    <div className={span === 2 ? 'sm:col-span-2' : span === 3 ? 'sm:col-span-3' : ''}>
      <label className={lab}>{t(l)}</label>
      <input className={input + (issue(k) ? ' border-amber-400' : '')} inputMode={type === 'number' ? 'decimal' : undefined} value={e[k] ?? ''} placeholder={t(ph)} onChange={ev => set(k, ev.target.value)} />
      {hint && <p className="text-[11px] text-neutral-500 mt-0.5 leading-snug">{t(hint)}</p>}
    </div>);
  const YN = ({ k, l, hint }) => (
    <div><label className={lab}>{t(l)}</label>
      <div className="flex gap-1">{[['yes', 'Yes'], ['no', 'No']].map(([v, label]) => (
        <button key={v} type="button" onClick={() => set(k, e[k] === v ? '' : v)}
          className={'flex-1 text-sm border rounded-md py-1.5 ' + (e[k] === v ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white border-neutral-300 text-neutral-700 hover:border-emerald-400')}>{t(label)}</button>))}</div>
      {hint && <p className="text-[11px] text-neutral-500 mt-0.5 leading-snug">{t(hint)}</p>}</div>);
  const Box = (Icon, title, sub, children) => (
    <section className="bg-white border border-neutral-200 rounded-xl p-5">
      <div className="flex items-center gap-2"><Icon className="w-4 h-4 text-emerald-700" /><h3 className="font-semibold">{t(title)}</h3></div>
      {sub && <p className="text-xs text-neutral-500 mt-0.5">{sub}</p>}
      <div className="grid sm:grid-cols-3 gap-3 mt-3">{children}</div>
    </section>);
  const list = (k, blank) => ({
    rows: e[k] || [],
    add: () => set(k, (e[k] || []).concat(blank)),
    upd: (i, patch) => set(k, (e[k] || []).map((x, j) => j === i ? Object.assign({}, x, patch) : x)),
    del: i => set(k, (e[k] || []).filter((_, j) => j !== i))
  });
  const refr = list('refrigerants', { gas: 'R32', kg: '' });
  const mats = list('materials', { name: '', tonnes: '', recycled_t: '' });

  return (
    <div className="space-y-4">
      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-sm text-emerald-950">
        <Rich text={t('Energy, fuel, water and donations come from your documents automatically. Fill in the rest once a year - about 10 minutes from your HR list, payroll, SSM profile and policy files. Every answer is tagged **declared** (management statement), **measured** or **estimated**, as SEDG asks.')} />
      </div>
      {issues.length > 0 && <div className="flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-md px-3 py-2"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
        <ul className="space-y-0.5">{issues.map(([, m, tpl, vars]) => <li key={m}>{t(tpl, vars)}</li>)}</ul></div>}

      {Box(Building2, "Company profile", t("Asked at the top of most supplier questionnaires."), <>
        {F({ k: "ssm_no", l: "SSM registration no.", ph: "e.g. 201501012345" })}
        {F({ k: "products", l: "Main products or services", span: 2 })}
        {F({ k: "sites", l: "Sites included", ph: "e.g. 1 factory, Shah Alam", span: 2 })}
        {F({ k: "hq_location", l: "Headquarters location" })}
      </>)}

      {Box(Users, "People (S2, S3)", t('Headcount at period end is in the Company section ({n}). Define who counts and keep it the same every year.', { n: state.company.employees || t('not set') }), <>
        {F({ k: "employee_types", l: "Employee types included", span: 3 })}
        {F({ k: "male", l: "Male employees", type: "number" })}{F({ k: "female", l: "Female employees", type: "number" })}
        <div></div>
        {F({ k: "age_u30", l: "Under 30", type: "number" })}{F({ k: "age_30_50", l: "Aged 30 to 50", type: "number" })}{F({ k: "age_o50", l: "Over 50", type: "number" })}
        {F({ k: "training_hours", l: "Total training hours", type: "number", hint: "All staff, whole year. Exclude on-the-job coaching by supervisors." })}
        {F({ k: "leavers", l: "Employees who left", type: "number" })}
        <div></div>
        {F({ k: "below_min_wage", l: "Paid below minimum wage", type: "number", hint: "Usually 0." })}
        {F({ k: "min_wage_rate", l: "Minimum wage applied (RM / month)", type: "number", hint: "Record the rate from the latest Minimum Wages Order you followed." })}
        <div></div>
      </>)}

      {Box(ShieldCheck, "Labour rights and safety (S1, S4)", t("Substantiated cases only. A count above 0 needs a short description."), <>
        {F({ k: "child_labour", l: "Child labour incidents", type: "number" })}{F({ k: "child_labour_nature", l: "Nature (if any)", span: 2 })}
        {F({ k: "forced_labour", l: "Forced labour incidents", type: "number" })}{F({ k: "forced_labour_nature", l: "Nature (if any)", span: 2 })}
        {YN({ k: "passports_kept", l: "Workers keep their own passports?" })}{YN({ k: "recruitment_fees", l: "Any worker paid recruitment fees?" })}<div></div>
        {F({ k: "fatalities", l: "Work-related fatalities", type: "number" })}{F({ k: "injuries", l: "Work-related injuries", type: "number", hint: "Cross-check with SOCSO claims." })}
        {F({ k: "hs_trained", l: "Staff trained on health & safety", type: "number" })}
      </>)}

      {Box(Landmark, "Governance (G1 to G5)", t("Policies help with MACC Act s.17A adequate procedures."), <>
        {F({ k: "directors", l: "Number of directors", type: "number", hint: "As on your SSM profile." })}{F({ k: "female_directors", l: "Female directors", type: "number" })}
        {F({ k: "audit_year", l: "Year of last audited accounts", ph: "e.g. 2024" })}
        {YN({ k: "code_of_conduct", l: "Code of Conduct" })}{YN({ k: "anti_corruption", l: "Anti-Corruption Policy" })}{YN({ k: "whistleblowing", l: "Whistleblowing Policy" })}
        {YN({ k: "health_safety", l: "Health and Safety Policy" })}{F({ k: "other_policies", l: "Other policies (comma-separated)", span: 2 })}
        {F({ k: "corruption", l: "Confirmed corruption incidents", type: "number" })}{F({ k: "corruption_nature", l: "Nature (if any)", span: 2 })}
        {F({ k: "abc_trained", l: "Staff trained on anti-bribery", type: "number" })}{F({ k: "privacy_complaints", l: "Customer privacy complaints", type: "number" })}
      </>)}

      <section className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
        <div><div className="flex items-center gap-2"><Leaf className="w-4 h-4 text-emerald-700" /><h3 className="font-semibold">{t('Environment - what is not on a bill')}</h3></div>
          <p className="text-xs text-neutral-500 mt-0.5">{t('Refrigerant, waste split, materials and solar. Electricity, fuel, water and donations come from your uploads.')}</p></div>

        <div>
          <div className="flex items-center justify-between"><span className={lab}>{t('Refrigerant recharged this year (from HVAC service reports)')}</span>
            <button className="text-xs text-emerald-700 inline-flex items-center gap-1" onClick={refr.add}><Plus className="w-3.5 h-3.5" />{t('Add gas')}</button></div>
          {refr.rows.length === 0 && <p className="text-xs text-neutral-500">{t('None added.')} <label className="ml-2"><input type="checkbox" checked={!!e.refrigerants_none} onChange={ev => set('refrigerants_none', ev.target.checked)} /> {t('No refrigerant was recharged')}</label></p>}
          {refr.rows.map((x, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px_auto_auto] gap-2 items-center mt-1">
              <select className={input} value={x.gas} onChange={ev => refr.upd(i, { gas: ev.target.value })}>{Object.entries(REFRIGERANTS).map(([k, g]) => <option key={k} value={k}>{t(g.label)}{g.gwp ? ' - GWP ' + g.gwp : ''}</option>)}</select>
              <input className={input} placeholder={t('kg')} value={x.kg} onChange={ev => refr.upd(i, { kg: ev.target.value })} />
              <label className="text-xs text-neutral-600 whitespace-nowrap"><input type="checkbox" checked={!!x.estimated} onChange={ev => refr.upd(i, { estimated: ev.target.checked })} /> {t('estimated')}</label>
              <button className="p-1 text-red-600" onClick={() => refr.del(i)}><Trash2 className="w-4 h-4" /></button></div>))}
          {refr.rows.some(x => x.gas === 'R22') && <p className="text-[11px] text-amber-800 mt-1">{t('R22 is a Montreal Protocol gas: it is reported separately, not in Scope 1 (GHG Protocol).')}</p>}
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          {F({ k: "waste_diverted_t", l: "Waste recycled / reused (t)", type: "number", hint: "Recycler weighing slips." })}
          {F({ k: "waste_disposed_t", l: "Waste to landfill / incineration (t)", type: "number", hint: "Generated = recycled + disposed." })}
          {F({ k: "sched_waste_t", l: "Scheduled waste (t)", type: "number", hint: "From DOE e-SWIS consignment notes." })}
          {YN({ k: "waste_estimated", l: "Are waste figures estimated?" })}
          {F({ k: "waste_method", l: "If estimated, how", span: 2, ph: "e.g. bin collections x bin volume x density" })}
        </div>

        <div>
          <div className="flex items-center justify-between"><span className={lab}>{t('Key materials for products and packaging (E5.1) - start with your top 5 by spend')}</span>
            <button className="text-xs text-emerald-700 inline-flex items-center gap-1" onClick={mats.add}><Plus className="w-3.5 h-3.5" />{t('Add material')}</button></div>
          {mats.rows.map((x, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px_140px_auto] gap-2 mt-1">
              <input className={input} placeholder={t('Material (e.g. PP resin)')} value={x.name} onChange={ev => mats.upd(i, { name: ev.target.value })} />
              <input className={input} placeholder={t('tonnes')} value={x.tonnes} onChange={ev => mats.upd(i, { tonnes: ev.target.value })} />
              <input className={input} placeholder={t('of which recycled (t)')} value={x.recycled_t} onChange={ev => mats.upd(i, { recycled_t: ev.target.value })} />
              <button className="p-1 text-red-600" onClick={() => mats.del(i)}><Trash2 className="w-4 h-4" /></button></div>))}
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          {F({ k: "solar_generated_kwh", l: "Solar generated (kWh)", type: "number", hint: "Inverter / monitoring portal export." })}
          {F({ k: "solar_exported_kwh", l: "Solar exported to grid (kWh)", type: "number" })}
          {F({ k: "water_other_m3", l: "Groundwater / rainwater (m3)", type: "number", hint: "0 if none." })}
          {F({ k: "donations_rm", l: "Donations (RM) - only if not in your ERP", type: "number", hint: "Leave blank to use donation lines from the GL export." })}
          {F({ k: "output_tonnes", l: "Tonnes of product sold", type: "number", hint: "For GHG intensity (optional)." })}
          {F({ k: "scope3", l: "Do you report Scope 3?", ph: "No" })}
          {F({ k: "reductions", l: "Energy / GHG reduction initiatives this year", span: 3, ph: "e.g. LED retrofit, about 45,000 kWh a year saved (estimated)" })}
        </div>
      </section>

      {Box(FileSignature, "Declaration", null, <>
        {F({ k: "submitter", l: "Name and position of person submitting", span: 2 })}
        {F({ k: "submit_date", l: "Date submitted", ph: "today" })}
      </>)}
    </div>
  );
}
