# Hot Take Meter API (Cloudflare Worker)

Replaces the old n8n webhooks (the n8n instance `afcnortherners.app.n8n.cloud` was gone: "404 – No instance here").

- Code: `worker.js`. Worker name: `hottakes`. Route: `afcnortherners.com/api/*` (Cloudflare account on the afcnortherners Gmail).
- `GET /api/takes` returns the Active rows of Airtable **Hot Takes**, sorted by Sort Order.
- `POST /api/vote` with `{"id":"rec…","vote":"yes"|"no"}` adds one vote (one per take, per visitor IP, per day).
- `POST /api/submit` with `{"text","team","website"}` saves a fan take as an inactive row (Active unchecked) for review; 3 per IP per day; honeypot field `website`.
- `GET /api/health` returns `{"ok":true,"hasToken":true}` when the secret is set.
- Secret (set in Cloudflare, never in this repo): `AIRTABLE_TOKEN`, an Airtable personal access token with
  `data.records:read` + `data.records:write`, limited to the AFC Northerners base.
- When redeploying through the API, keep the secret: send `"keep_bindings": ["secret_text"]` in the upload metadata.
- Backup: if the API is down, the site shows takes from `data/hot-takes.json` with voting paused. The Wednesday job
  refreshes that file whenever it changes the Active takes.
