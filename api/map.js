/**
 * Vercel function: POST /api/map { questions: [{ id, text, unit }], fields: [{ id, label, unit }] } -> { map: { questionId: fieldId } }
 * Matches questionnaire wording the rules do not know to one of the app's data points. It only CHOOSES a data point
 * from the list given; it never writes an answer or a number. Only question text is sent - no company data.
 *
 * Env: GEMINI_API_KEY (required), GEMINI_MODEL (optional).
 */
const LIMIT = 40, WINDOW_MS = 10 * 60 * 1000, calls = [];

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const now = Date.now();
  while (calls.length && now - calls[0] > WINDOW_MS) calls.shift();
  if (calls.length >= LIMIT) return res.status(429).json({ error: 'The AI mapper is busy. Try again in a few minutes.' });
  calls.push(now);
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(503).json({ error: 'AI matching is not switched on (no GEMINI_API_KEY on the server).' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const questions = (Array.isArray(body.questions) ? body.questions : []).slice(0, 150)
    .map(q => ({ id: String(q.id).slice(0, 12), text: String(q.text || '').slice(0, 300), unit: String(q.unit || '').slice(0, 30) }));
  const fields = (Array.isArray(body.fields) ? body.fields : []).slice(0, 200)
    .map(f => ({ id: String(f.id).replace(/[^a-z0-9_]/gi, '').slice(0, 40), label: String(f.label || '').slice(0, 120), unit: String(f.unit || '').slice(0, 20) }));
  if (!questions.length || !fields.length) return res.status(400).json({ error: 'questions and fields are required' });
  const ids = new Set(fields.map(f => f.id));

  const prompt = 'You match questions from a supplier ESG questionnaire (Malaysian SME, SEDG / GRI style) to data points.\n' +
    'For each question pick the ONE data point whose value answers it exactly, or null if none does. Do not guess loosely: ' +
    'a share/percentage question needs a share data point, a count question needs a count, a yes/no policy question needs that policy.\n' +
    'Return JSON only: {"map":{"<question id>":"<data point id or null>"}}\n\nDATA POINTS:\n' +
    fields.map(f => f.id + ' | ' + f.label + (f.unit ? ' | ' + f.unit : '')).join('\n') +
    '\n\nQUESTIONS:\n' + questions.map(q => q.id + ' | ' + q.text + (q.unit ? ' | unit: ' + q.unit : '')).join('\n');

  const models = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash'];
  let data = {}, r = null;
  for (const model of models) {
    r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } })
    });
    data = await r.json().catch(() => ({}));
    if (r.ok) break;
    if (!/not (found|available)|no longer available|is not supported|high demand|overloaded|unavailable|try again|rate|quota/i.test((data.error && data.error.message) || '') && ![429, 500, 503].includes(r.status)) break;
    await new Promise(w => setTimeout(w, 1200));
  }
  if (!r.ok) return res.status(502).json({ error: 'AI matching failed: ' + ((data.error && data.error.message) || r.statusText) });
  const text = (((data.candidates || [])[0] || {}).content || { parts: [] }).parts.map(p => p.text || '').join('');
  let parsed = {};
  try { parsed = JSON.parse(text.replace(/^```(json)?|```$/g, '').trim()); } catch (e) { return res.status(502).json({ error: 'AI matching returned something unreadable.' }); }
  const map = {};
  questions.forEach(q => { const f = parsed.map && parsed.map[q.id]; if (f && ids.has(f)) map[q.id] = f; });   // only ids from our list
  return res.status(200).json({ map });
}
