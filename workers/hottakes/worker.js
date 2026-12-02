// AFC Northerners — Hot Take Meter API (Cloudflare Worker)
// Replaces the old n8n webhooks. Runs on afcnortherners.com/api/*
//   GET  /api/takes  -> the Active takes from Airtable, sorted by Sort Order
//   POST /api/vote   -> {id: "rec...", vote: "yes"|"no"}  adds one vote in Airtable
//   POST /api/submit -> {text, team, website}  saves a fan's take as INACTIVE for review (Active stays unchecked)
// Needs one secret in Cloudflare: AIRTABLE_TOKEN (an Airtable token with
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
async function handleSubmit(req, env) {
  let body;
  try { body = await req.json(); } catch { return json(req, { error: 'bad json' }, 400); }
  if (body && body.website) return json(req, { ok: true });                 // honeypot: bots fill this in, say "ok" and drop it
  const text = String((body && body.text) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const team = body && body.team;
  if (text.length < 10 || text.length > 300 || !LANES.includes(team) || /https?:\/\//i.test(text)) {
    return json(req, { error: 'bad take' }, 400);
  }
  // Best-effort limit: 3 submissions per IP per day.
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const cache = caches.default;
  const key = new Request(`https://submits.internal/${ip}`);
  const hit = await cache.match(key);
  const n = hit ? parseInt(await hit.text(), 10) || 0 : 0;
  if (n >= 3) return json(req, { error: 'too many' }, 429);
  const r = await at(env, API, {
    method: 'POST',
    body: JSON.stringify({ fields: { [F.text]: text, [F.team]: team } }),   // Active left unchecked: Jan/Claude review first
  });
  if (!r.ok) return json(req, { error: 'save failed' }, 502);
  await cache.put(key, new Response(String(n + 1), { headers: { 'Cache-Control': 'max-age=86400' } }));
  return json(req, { ok: true });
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
