// Turning uploaded files into records: photos/PDFs via the AI reader (api/read.js), ERP / Excel / CSV exports by rules.
import * as XLSX from 'xlsx';
import JSZip from 'jszip';

export async function sha256(blob) {
  const h = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export const kindOf = f => /\.(xlsx|xls|csv)$/i.test(f.name) ? 'erp' : (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name)) ? 'image'
  : (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) ? 'pdf' : 'other';

/** Photos are scaled to at most 1800 px (JPEG) so they upload quickly; PDFs are sent as they are. */
async function toPayload(file) {
  let blob = file, mime = file.type || 'application/pdf';
  if (/^image\/(jpeg|png|webp)$/.test(mime)) {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    mime = 'image/jpeg';
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return { mimeType: mime, data: btoa(s) };
}

/** Sends the file to the reader; a busy or failed read is retried twice (2 s, then 5 s). */
export async function readWithAI(file) {
  const body = JSON.stringify(Object.assign({ name: file.name }, await toPayload(file)));
  let last = null;
  for (const wait of [0, 2000, 5000]) {
    if (wait) await new Promise(w => setTimeout(w, wait));
    const r = await fetch('/api/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => null);
    const data = r ? await r.json().catch(() => ({})) : {};
    if (r && r.ok) return data.items || [];
    last = { r, data };
    if (!r || r.status === 404 || r.status === 400 || data.notConfigured) break;   // retrying will not help
  }
  const e = new Error((last.data && last.data.error) || 'Could not reach the reader.');
  e.notConfigured = !last.r || last.r.status === 404 || !!last.data.notConfigured;
  throw e;
}

// ---- ERP / Excel / CSV ----------------------------------------------------------------------------------
const RULES = [
  [/natural gas|gas malaysia|mmbtu/i, 'natural_gas'],
  [/\blpg\b|gas cylinder|liquefied petroleum|petronas gas|tong gas/i, 'lpg'],
  [/diesel|\bdsl\b|gasoil|euro ?5 ?b?10/i, 'diesel'],
  [/petrol|ron ?9[57]|gasoline|primax|v-?power|fuel save/i, 'petrol_vehicles'],
  [/electric|\btnb\b|tenaga|\bkwh\b|sesb|sarawak energy/i, 'electricity'],
  [/\bwater\b|ranhill|\bsaj\b|air selangor|syabas|\bm3\b/i, 'water'],
  [/waste|scrap|recycl|sampah|disposal/i, 'waste'],
  [/donat|sumbangan|derma|charit|sponsor|zakat|\bcsr\b|community/i, 'donation']
];
const STATIONARY = /genset|generator|boiler|burner|machine|plant|bulk|tank|stationary|janakuasa/i;
const VEHICLE = /lorry|vehicle|fleet|truck|\bvan\b|\bcar\b|kenderaan|transport|forklift|\b[A-Z]{1,3} ?\d{1,4}\b/i;
const COLS = {
  desc: /desc|item|material|particular|text|narration|product|account name|gl name/i,
  qty: /qty|quantity|volume|usage|consumption|litre|liter|kwh|kuantiti/i,
  unit: /^uom$|unit|\buom\b/i,
  amount: /amount|total|value|\brm\b|myr|debit|cost|price/i,
  date: /date|posting|tarikh|period/i,
  vendor: /vendor|supplier|payee|creditor|pembekal/i,
  ref: /doc|ref|invoice|voucher|\bno\b/i
};

const toYm = v => {
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 7);
  const s = String(v || '').trim();
  let m = s.match(/(\d{4})[-/.](\d{1,2})/); if (m) return m[1] + '-' + m[2].padStart(2, '0');
  m = s.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); if (m) return m[3] + '-' + m[2].padStart(2, '0');
  return '';
};
const numOf = v => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null; };

/** Rows of an ERP / accounting export -> record drafts. Only fuel, energy, water, waste and donation lines are kept. */
export async function readSpreadsheet(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const out = [];
  for (const sheetName of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, raw: true, defval: '' });
    const hi = rows.findIndex(r => r.filter(c => typeof c === 'string' && c.trim()).length >= 3);
    if (hi < 0) continue;
    const head = rows[hi].map(h => String(h).trim());
    const col = {};
    Object.entries(COLS).forEach(([k, re]) => { const i = head.findIndex((h, j) => re.test(h) && !Object.values(col).includes(j)); if (i >= 0) col[k] = i; });
    if (col.desc === undefined) continue;
    rows.slice(hi + 1).forEach((r, n) => {
      const text = head.map((h, i) => r[i]).filter(x => typeof x === 'string').join(' ');
      const rule = RULES.find(([re]) => re.test(text));
      if (!rule) return;
      let category = rule[1];
      if (category === 'diesel') category = STATIONARY.test(text) ? 'diesel_stationary' : VEHICLE.test(text) ? 'diesel_vehicles' : 'diesel_stationary';
      let qty = col.qty !== undefined ? numOf(r[col.qty]) : null;
      if (category === 'donation') qty = col.amount !== undefined ? numOf(r[col.amount]) : qty;   // a donation is counted in RM
      out.push({
        category, quantity: qty !== null && qty > 0 ? qty : null, unit: col.unit !== undefined ? String(r[col.unit] || '') : '',
        amount_rm: col.amount !== undefined ? numOf(r[col.amount]) : null, period: col.date !== undefined ? toYm(r[col.date]) : '',
        date: col.date !== undefined && r[col.date] instanceof Date ? r[col.date].toISOString().slice(0, 10) : String(col.date !== undefined ? r[col.date] : ''),
        vendor: col.vendor !== undefined ? String(r[col.vendor] || '') : '', account: '', reference: col.ref !== undefined ? String(r[col.ref] || '') : '',
        confidence: qty ? 0.9 : 0.3, note: 'ERP ' + sheetName + ' row ' + (hi + n + 2) + ': ' + String(r[col.desc] || '').slice(0, 80)
      });
    });
  }
  return out;
}

const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic',
  csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel' };

/** Replaces each .zip with the files inside it (folders flattened; hidden and system files skipped). */
export async function expandZips(files, note) {
  const out = [];
  for (const f of files) {
    if (!/\.zip$/i.test(f.name)) { out.push(f); continue; }
    try {
      const zip = await JSZip.loadAsync(f);
      const entries = Object.values(zip.files).filter(e => !e.dir && !/(^|\/)(__MACOSX|\.)/.test(e.name));
      for (const e of entries) {
        const name = e.name.split('/').pop(), ext = (name.split('.').pop() || '').toLowerCase();
        out.push(new File([await e.async('blob')], name, { type: MIME[ext] || '' }));
      }
      if (!entries.length) note(f.name + ': the zip is empty.');
    } catch (e) { note(f.name + ': could not open this zip.'); }
  }
  return out;
}
