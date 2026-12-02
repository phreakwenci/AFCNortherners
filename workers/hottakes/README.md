# Hot Take Meter API (Cloudflare Worker)

Replaces the old n8n webhooks (the n8n instance `afcnortherners.app.n8n.cloud` was gone: "404 – No instance here").

- Code: `worker.js`. Worker name: `hottakes`. Route: `afcnortherners.com/api/*` (Cloudflare account on the afcnortherners Gmail).
- `GET /api/takes` returns the Active rows of Airtable **Hot Takes**, sorted by Sort Order.
- `POST /api/vote` with `{"id":"rec…","vote":"yes"|"no"}` adds one vote (one per take, per visitor IP, per day).
- `POST /api/submit` with `{"text","team","website","elapsed"}`: **auto-moderated**. House rules (Jan): it's football, so injuries, crime,
  politics, swearing and raunchy are all fine and go live. Racism, bigotry or hate of any kind is not, and neither are bots.
  - Goes **live** immediately (Active) when it passes, including injury/crime/politics talk, swearing and raunchy.
  - **Rejected** (not saved): hate speech (Llama Guard S10) or child sexual exploitation (S4); links, emails, phone numbers, spam, all caps.
  - Saved **inactive for review**: threats / wishing death on someone, sweeping claims about a group, doxxing/privacy (S7), weapons (S9),
    self-harm (S11), other AI flags, or the AI check unavailable (never publishes blind).
  - Bots: must come from afcnortherners.com (Origin header), hidden honeypot field `website`, a human-speed check (`elapsed` ms since the form
    opened, <1.5s is dropped), 3 submissions per IP per day.
  - At most 12 takes stay Active: the oldest are switched off (never deleted).
- `GET /api/health` returns `{"ok":true,"hasToken":true}` when the secret is set.
- Secret (set in Cloudflare, never in this repo): `AIRTABLE_TOKEN`, an Airtable personal access token with
  `data.records:read` + `data.records:write`, limited to the AFC Northerners base.
- When redeploying through the API, keep the secret: send `"keep_bindings": ["secret_text"]` in the upload metadata.
- Backup: if the API is down, the site shows takes from `data/hot-takes.json` with voting paused. The Wednesday job
  refreshes that file whenever it changes the Active takes.

## One-time setup for auto-approval
In Cloudflare: Workers & Pages → hottakes → Settings → Bindings → Add → **Workers AI**, variable name exactly `AI`.
Until that binding exists, every fan take is saved for review (nothing goes live automatically).
