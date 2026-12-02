// AFC Northerners — Hot Take Meter API (Cloudflare Worker)
// Replaces the old n8n webhooks. Runs on afcnortherners.com/api/*
//   GET  /api/takes  -> the Active takes from Airtable, sorted by Sort Order
//   POST /api/vote   -> {id: "rec...", vote: "yes"|"no"}  adds one vote in Airtable
//   POST /api/submit -> {text, team, website}  auto-moderated: clean takes go live at once, doubtful ones are saved INACTIVE for review
// Needs: secret AIRTABLE_TOKEN, and (for auto-approval) a Workers AI binding named AI. Without the binding every fan take goes to review.
// Secret: AIRTABLE_TOKEN (an Airtable token with
// data.records:read + data.records:write on the AFC Northerners base only).

const BASE = 'appnddOLSU3eJWA0M';
const TABLE = 'tblt6oqNTT99SLQqm';                 // Hot Takes
const F = {
  text: 'fldRQ0Z7Cf4yxkEyb', active: 'fldJihyFEq3369z9H', sort: 'fldPQuONcvn1IVElK',
  yes: 'fldcsAl4Mqkb3V7af', no: 'fldEE02ORbGqULCy7', team: 'fldLbmjDFnwycrfrF',
};
const API = `https://api.airtable.com/v0/${BASE}/${TABLE}`;
const ALLOWED_ORIGINS = ['https://afcnortherners.com', 'https://www.afcnortherners.com'];

function cors(req) {
  const o = req.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}
function json(req, body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', ...cors(req), ...extra },
  });
}
function at(env, url, init = {}) {
  return fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${env.AIRTABLE_TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
}

async function listTakes(env) {
  const p = new URLSearchParams();
  p.set('filterByFormula', '{Active}');
  p.set('returnFieldsByFieldId', 'true');
  p.append('sort[0][field]', F.sort);
  p.append('sort[0][direction]', 'asc');
  for (const f of [F.text, F.yes, F.no, F.team, F.sort]) p.append('fields[]', f);
  const r = await at(env, `${API}?${p}`);
  if (!r.ok) throw new Error('Airtable list failed: ' + r.status);
  const d = await r.json();
  return d.records.map(x => ({
    id: x.id,
    text: x.fields[F.text] || '',
    team: (x.fields[F.team] && x.fields[F.team].name) || x.fields[F.team] || '',
    yes: x.fields[F.yes] || 0,
    no: x.fields[F.no] || 0,
  })).filter(t => t.text);
}

async function handleVote(req, env) {
  let body;
  try { body = await req.json(); } catch { return json(req, { error: 'bad json' }, 400); }
  const { id, vote } = body || {};
  if (!/^rec[A-Za-z0-9]{14}$/.test(id || '') || !['yes', 'no'].includes(vote)) {
    return json(req, { error: 'bad vote' }, 400);
  }
  // Best-effort: one vote per take per IP per day (stops casual spamming).
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const cache = caches.default;
  const key = new Request(`https://votes.internal/${id}/${ip}`);
  if (await cache.match(key)) return json(req, { ok: true, duplicate: true });

  const r = await at(env, `${API}/${id}?returnFieldsByFieldId=true`);
  if (!r.ok) return json(req, { error: 'not found' }, 404);
  const rec = await r.json();
  if (!rec.fields[F.active]) return json(req, { error: 'take not active' }, 400);
  const field = vote === 'yes' ? F.yes : F.no;
  const next = (rec.fields[field] || 0) + 1;
  const u = await at(env, `${API}/${id}?returnFieldsByFieldId=true`, {
    method: 'PATCH', body: JSON.stringify({ fields: { [field]: next } }),
  });
  if (!u.ok) return json(req, { error: 'save failed' }, 502);
  await cache.put(key, new Response('1', { headers: { 'Cache-Control': 'max-age=86400' } }));
  return json(req, { ok: true, yes: vote === 'yes' ? next : rec.fields[F.yes] || 0, no: vote === 'no' ? next : rec.fields[F.no] || 0 });
}

const LANES = ['Browns', 'Steelers', 'Bengals', 'Ravens', 'All'];
const MAX_ACTIVE = 12;   // the meter never shows more than this many takes; the oldest drop off

// ---------- automated moderation ----------
// Result: {verdict: 'reject' | 'review' | 'live', reason}
//   reject = obvious junk (links, contact info, spam). Nothing is saved.
//   review = saved INACTIVE for Jan/Claude to look at (sensitive topic, rough language, or the AI check flagged it / was unavailable).
//   live   = saved ACTIVE right away.
// House rules (Jan): this is football, so injuries, crime, politics, swearing and raunchy humour are all FINE and go live.
// NOT allowed: racism, bigotry or hate of any kind (rejected), and bots. Held for a human: threats/wishing death, doxxing,
// self-harm, and sweeping claims about a group.
const RX_REJECT = [
  /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|gg|ly|xyz|me)\b/i,        // links
  /[\w.+-]+@[\w-]+\.[\w.]+/,                                                       // email addresses
  /(\+?\d[\s().-]?){9,}/,                                                          // phone numbers
  /(.)\1{6,}/,                                                                     // aaaaaaa
  /\b(\w+)(\s+\1){3,}\b/i,                                                         // spam word spam word
];
const RX_SENSITIVE = [
  /\b(all|every|these|those|you people)\s+(black|white|jewish|jews?|muslims?|mexicans?|asians?|gays?|trans|women|immigrants?|latinos?|indians?)\b/i,  // sweeping claims about a group (bigotry check)
  /\b(kill (him|her|them|yourself)|hope .* dies?|should die|rot in)\b/i,                                                                          // threats / wishing death on someone
];

// Llama Guard categories: S10 = hate (racism, bigotry) and S4 = child sexual exploitation -> rejected outright.
// Allowed (football talk: injuries, crime, accusations, politics, raunchy): S1 violent crimes, S2 non-violent crimes, S3 sex-related crimes,
// S5 defamation, S6 specialized (medical) advice, S12 sexual content, S13 elections. Anything else flagged (privacy/doxxing S7, weapons S9,
// self-harm S11, unknown) goes to a human.
const REJECT_CATS = ['S10', 'S4'];
const ALLOW_CATS = ['S1', 'S2', 'S3', 'S5', 'S6', 'S12', 'S13'];

async function moderate(text, env) {
  for (const rx of RX_REJECT) if (rx.test(text)) return { verdict: 'reject', reason: 'links/contact info/spam' };
  const letters = text.replace(/[^a-z]/gi, '');
  if (letters.length > 15 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.8) return { verdict: 'reject', reason: 'all caps' };
  for (const rx of RX_SENSITIVE) if (rx.test(text)) return { verdict: 'review', reason: 'sensitive topic or rough language' };
  // AI safety check (Cloudflare Workers AI, Llama Guard). Needs a Workers AI binding named AI.
  // If it isn't set up, or it errors, we do NOT publish blindly: the take goes to review.
  if (!env.AI) return { verdict: 'review', reason: 'AI check not configured' };
  try {
    const res = await env.AI.run('@cf/meta/llama-guard-3-8b', { messages: [{ role: 'user', content: text }] });
    const out = res && (res.response !== undefined ? res.response : res);
    const safe = (out && typeof out === 'object') ? out.safe === true : /^\s*safe\b/i.test(String(out));
    if (safe) return { verdict: 'live', reason: 'passed' };
    const cats = (out && typeof out === 'object' && Array.isArray(out.categories)) ? out.categories : (String(out).match(/S\d+/g) || []);
    if (cats.some(c => REJECT_CATS.includes(c))) return { verdict: 'reject', reason: 'hate speech' };          // racism / bigotry: never published, never saved
    if (cats.length && cats.every(c => ALLOW_CATS.includes(c))) return { verdict: 'live', reason: 'football talk is fine' };
    return { verdict: 'review', reason: 'AI flagged' };
  } catch (e) {
    return { verdict: 'review', reason: 'AI check failed' };
  }
}

// Keep the meter fresh: if more than MAX_ACTIVE takes are Active, switch off the oldest ones (never deletes: votes are history).
async function trimActive(env, keepId) {
  try {
    const p = new URLSearchParams();
    p.set('filterByFormula', '{Active}'); p.set('returnFieldsByFieldId', 'true');
    p.append('sort[0][field]', 'fldkd4XgNPlmqHzBH'); p.append('sort[0][direction]', 'asc');   // Created, oldest first
    p.append('fields[]', F.text);
    const r = await at(env, `${API}?${p}`);
    if (!r.ok) return;
    const recs = (await r.json()).records.filter(x => x.id !== keepId);
    const extra = recs.length + 1 - MAX_ACTIVE;
    for (const x of recs.slice(0, Math.max(0, extra))) {
      await at(env, `${API}/${x.id}`, { method: 'PATCH', body: JSON.stringify({ fields: { [F.active]: false } }) });
    }
  } catch (e) { /* best effort */ }
}

async function handleSubmit(req, env) {
  let body;
  try { body = await req.json(); } catch { return json(req, { error: 'bad json' }, 400); }
  const origin = req.headers.get('Origin');
  if (!ALLOWED_ORIGINS.includes(origin)) return json(req, { error: 'forbidden' }, 403);   // scripts/other sites can't post here
  if (typeof body.elapsed === 'number' && body.elapsed < 1500) return json(req, { ok: true, status: 'review' });   // sent faster than a human can type: drop quietly
  if (body && body.website) return json(req, { ok: true, status: 'review' });   // honeypot: bots fill this in; pretend it worked, drop it
  const text = String((body && body.text) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const team = body && body.team;
  if (text.length < 10 || text.length > 300 || !LANES.includes(team)) return json(req, { error: 'bad take' }, 400);

  // Best-effort limit: 3 submissions per IP per day.
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const cache = caches.default;
  const key = new Request(`https://submits.internal/${ip}`);
  const hit = await cache.match(key);
  const n = hit ? parseInt(await hit.text(), 10) || 0 : 0;
  if (n >= 3) return json(req, { error: 'too many' }, 429);

  const m = await moderate(text, env);
  if (m.verdict === 'reject') return json(req, { error: m.reason === 'hate speech' ? 'hate' : 'blocked' }, 400);

  const live = m.verdict === 'live';
  const fields = { [F.text]: text, [F.team]: team };
  if (live) { fields[F.active] = true; fields[F.sort] = 1000 + (2000000000 - Math.floor(Date.now() / 1000)); }  // newest fan take first, after Jan's curated ones
  const r = await at(env, API, { method: 'POST', body: JSON.stringify({ fields, returnFieldsByFieldId: true }) });
  if (!r.ok) return json(req, { error: 'save failed' }, 502);
  const rec = await r.json();
  if (live) await trimActive(env, rec.id);
  await cache.put(key, new Response(String(n + 1), { headers: { 'Cache-Control': 'max-age=86400' } }));
  return json(req, { ok: true, status: live ? 'live' : 'review' });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
    try {
      if (url.pathname === '/api/takes' && req.method === 'GET') {
        return json(req, await listTakes(env), 200, { 'Cache-Control': 'public, max-age=30' });
      }
      if (url.pathname === '/api/vote' && req.method === 'POST') return await handleVote(req, env);
      if (url.pathname === '/api/submit' && req.method === 'POST') return await handleSubmit(req, env);
      if (url.pathname === '/api/health') return json(req, { ok: true, hasToken: !!env.AIRTABLE_TOKEN });
      return json(req, { error: 'not found' }, 404);
    } catch (e) {
      return json(req, { error: 'server error' }, 500);
    }
  },
};
