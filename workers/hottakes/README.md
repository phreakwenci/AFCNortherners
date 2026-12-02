# Hot Take Meter API (Cloudflare Worker)

Replaces the old n8n webhooks (the n8n instance `afcnortherners.app.n8n.cloud` was gone: "404 – No instance here").

- Code: `worker.js`. Worker name: `hottakes`. Route: `afcnortherners.com/api/*` (Cloudflare account on the afcnortherners Gmail).
- `GET /api/takes` returns the Active rows of Airtable **Hot Takes**, sorted by Sort Order.
- `POST /api/vote` with `{"id":"rec…","vote":"yes"|"no"}` adds one vote (one per take, per visitor IP, per day).
- `POST /api/submit` with `{"text","team","website"}`: **auto-moderated**. Clean takes go live (Active) immediately; doubtful ones are saved
  inactive for Jan/Claude to review; obvious junk (links, emails, phone numbers, spam, all caps) is rejected. 3 per IP per day;
  honeypot field `website`. At most 12 takes stay Active: the oldest are switched off (never deleted).
  Checks: rules (links/contact info/spam; sensitive topics such as arrests, injuries, politics and rough language go to review),
  then Cloudflare **Workers AI** (Llama Guard). If the AI check is not set up or errors, the take goes to review, never live.
- `GET /api/health` returns `{"ok":true,"hasToken":true}` when the secret is set.
- Secret (set in Cloudflare, never in this repo): `AIRTABLE_TOKEN`, an Airtable personal access token with
  `data.records:read` + `data.records:write`, limited to the AFC Northerners base.
- When redeploying through the API, keep the secret: send `"keep_bindings": ["secret_text"]` in the upload metadata.
- Backup: if the API is down, the site shows takes from `data/hot-takes.json` with voting paused. The Wednesday job
  refreshes that file whenever it changes the Active takes.

## One-time setup for auto-approval
In Cloudflare: Workers & Pages → hottakes → Settings → Bindings → Add → **Workers AI**, variable name exactly `AI`.
Until that binding exists, every fan take is saved for review (nothing goes live automatically).
