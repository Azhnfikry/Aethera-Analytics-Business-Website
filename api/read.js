/**
 * Vercel function: POST /api/read { name, mimeType, data (base64) } -> { items: [...] }
 * Reads a photo or PDF of a Malaysian receipt or utility bill with Gemini (vision) and returns the figures.
 * The user confirms every figure in the app before it counts. Nothing is stored here.
 *
 * Env (Vercel > Settings > Environment Variables, never in code): GEMINI_API_KEY (required), GEMINI_MODEL (optional).
 */
const CATS = ['electricity', 'diesel_stationary', 'diesel_vehicles', 'petrol_vehicles', 'lpg', 'natural_gas', 'water', 'waste', 'other'];

const PROMPT = `You read Malaysian business receipts, invoices and utility bills for a carbon (GHG) inventory.
Return JSON only: {"items":[{...}]} with one item per fuel/utility line found (usually one). Each item:
- "category": one of ${CATS.join(', ')}.
  Electricity bills (TNB, SESB, Sarawak Energy) -> electricity. Fuel station receipts: diesel -> diesel_vehicles,
  petrol (RON95/RON97/Primax/V-Power) -> petrol_vehicles. Diesel delivered in bulk to premises/generators -> diesel_stationary.
  LPG cylinders -> lpg. Gas Malaysia piped gas -> natural_gas. Water (Ranhill SAJ, Air Selangor, etc.) -> water. Anything else -> other.
- "quantity": number in the category's unit (electricity kWh; diesel/petrol litres; lpg kg (cylinder size x count, e.g. 14kg x 2 = 28);
  natural_gas MMBtu (convert GJ/1.055 or kWh/293.07); water m3; waste kg). null if not shown. Never guess a quantity from the price.
- "unit": the unit used.
- "amount_rm": total paid in RM for this item, number or null.
- "date": document date YYYY-MM-DD or null. "period": the month the usage belongs to, YYYY-MM (bills: the billing period end month).
- "vendor": seller or utility name. "account": account/meter number if shown, else null. "reference": receipt/invoice/bill number or null.
- "confidence": 0-1 how sure you are of the quantity. "note": short note if something is unclear, else "".`;

const LIMIT = 60, WINDOW_MS = 10 * 60 * 1000, calls = [];   // per instance: keeps a public demo from running up the bill

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const now = Date.now();
  while (calls.length && now - calls[0] > WINDOW_MS) calls.shift();
  if (calls.length >= LIMIT) return res.status(429).json({ error: 'The reader is busy. Try again in a few minutes.' });
  calls.push(now);
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(503).json({ error: 'Automatic reading is not switched on (no GEMINI_API_KEY on the server).', notConfigured: true });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const mime = String(body.mimeType || '');
  if (!/^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(mime)) return res.status(400).json({ error: 'Only photos (JPG/PNG/WEBP/HEIC) and PDFs can be read.' });
  if (!body.data || String(body.data).length > 6_000_000) return res.status(400).json({ error: 'File missing or too large (max about 4 MB).' });

  // newest first; a model Google has retired for this key is skipped
  const models = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash'];
  let data = {}, r = null, model = '';
  for (model of models) {
    r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: PROMPT }, { inline_data: { mime_type: mime, data: body.data } }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' }
      })
    });
    data = await r.json().catch(() => ({}));
    if (r.ok) break;
    // busy or retired model: wait a moment and try the next one
    if (!/not (found|available)|no longer available|is not supported|high demand|overloaded|unavailable|try again|rate|quota/i.test((data.error && data.error.message) || '') && ![429, 500, 503].includes(r.status)) break;
    await new Promise(w => setTimeout(w, 1200));
  }
  if (!r.ok) return res.status(502).json({ error: 'The reader failed: ' + ((data.error && data.error.message) || r.statusText) });
  const text = (((data.candidates || [])[0] || {}).content || { parts: [] }).parts.map(p => p.text || '').join('');
  let parsed;
  try { parsed = JSON.parse(text.replace(/^```(json)?|```$/g, '').trim()); } catch (e) { return res.status(502).json({ error: 'The reader returned something unreadable. Try a clearer photo.' }); }
  const items = (Array.isArray(parsed) ? parsed : parsed.items || []).slice(0, 20).map(i => ({
    category: CATS.includes(i.category) ? i.category : 'other',
    quantity: Number.isFinite(Number(i.quantity)) && i.quantity !== null ? Number(i.quantity) : null,
    unit: String(i.unit || ''), amount_rm: Number.isFinite(Number(i.amount_rm)) && i.amount_rm !== null ? Number(i.amount_rm) : null,
    date: /^\d{4}-\d{2}-\d{2}$/.test(i.date) ? i.date : null, period: /^\d{4}-\d{2}$/.test(i.period) ? i.period : null,
    vendor: String(i.vendor || '').slice(0, 120), account: i.account ? String(i.account).slice(0, 40) : '',
    reference: i.reference ? String(i.reference).slice(0, 60) : '', confidence: Math.max(0, Math.min(1, Number(i.confidence) || 0)),
    note: String(i.note || '').slice(0, 200)
  }));
  return res.status(200).json({ items, model });
}
