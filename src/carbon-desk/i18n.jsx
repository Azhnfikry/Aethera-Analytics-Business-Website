// Interface language: English (default) or Bahasa Malaysia.
// Strings are written in English in the components and looked up here, so a missing translation simply shows the English.
// Only the screen is translated: reports, the Excel workbook and the filled questionnaire stay in English,
// because SEDG submissions, buyers and banks expect English.
import React, { createContext, useContext } from 'react';
import MS from './i18n.ms.js';

export const LANGS = [['en', 'EN', 'English'], ['ms', 'BM', 'Bahasa Malaysia']];
const KEY = 'aethera-lang';

/** ?lang=ms in the address wins (handy for sharing a BM link), then the last choice, then English. */
export function initialLang() {
  try {
    const q = new URLSearchParams(window.location.search).get('lang');
    if (q === 'ms' || q === 'bm') return 'ms';
    if (q === 'en') return 'en';
    return localStorage.getItem(KEY) === 'ms' ? 'ms' : 'en';
  } catch { return 'en'; }
}
export function storeLang(lang) {
  try { localStorage.setItem(KEY, lang); } catch { /* private mode: language is not remembered */ }
  document.documentElement.lang = lang === 'ms' ? 'ms' : 'en';
}

/** translate('ms', 'Reading {n} files', { n: 3 }) */
export function translate(lang, s, vars) {
  if (s === null || s === undefined) return s;
  let out = lang === 'ms' && MS[s] !== undefined ? MS[s] : s;
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  return out;
}

export const LangContext = createContext('en');
export function useT() {
  const lang = useContext(LangContext);
  return (s, vars) => translate(lang, s, vars);
}

/** Renders **bold** parts of a translated string. */
export function Rich({ text }) {
  return <>{String(text).split(/\*\*(.+?)\*\*/).map((p, i) => i % 2 ? <b key={i}>{p}</b> : p)}</>;
}
