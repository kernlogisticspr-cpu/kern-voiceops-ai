# Deployment guide (Cloudflare dashboard or Wrangler)

Create **new, dedicated resources** for the sandbox. Do not reuse production Workers, databases, agents or phone numbers.

## 1. D1 database
Dashboard: Storage & databases → D1 → Create database (for example `voiceops-sandbox-db`). Open its Console, paste `schema.sql` and run it. Check:

```sql
SELECT reference, status FROM demo_deliveries ORDER BY reference;
```

All 30 rows (`DEMO-001` to `DEMO-030`) start as `awaiting_confirmation`. The script never deletes or overwrites rows, so you can re-run it on an existing sandbox database to add missing references.

Wrangler: `npx wrangler d1 create voiceops-sandbox-db` then `npx wrangler d1 execute voiceops-sandbox-db --remote --file=schema.sql`.

## 2. Worker
Dashboard: Workers & Pages → Create → Hello World → name it → Deploy → Edit code → replace the source with `src/worker.js` → Deploy. No dependencies and no custom domain are needed; the default `workers.dev` URL works.

Wrangler: `npx wrangler deploy` with `wrangler.toml` filled in from `wrangler.toml.example`.

## 3. D1 binding
Worker → Bindings → Add → D1 database. Variable name `DB`, database from step 1. Deploy.

Open the Worker URL: the board lists the synthetic deliveries. `/health` should return `status: ok`, `mode: sandbox`, and `telephony_configured` / `tools_configured` both `false` until step 4.

## 4. Variables and secrets
Worker → Settings → Variables and Secrets:

- `PUBLIC_BASE_URL` — exact HTTPS origin of the Worker, no trailing slash.
- `ELEVENLABS_AGENT_ID` — your dedicated sandbox agent.
- `DEMO_TOOL_TOKEN` (secret) — a fresh, high-entropy random value. Store the same value as an ElevenLabs workspace secret.
- `ELEVENLABS_API_KEY` (secret) — a restricted key with the minimum scope for register-call, a low credit limit and an expiry.
- `TWILIO_AUTH_TOKEN` (secret) — the auth token of the Twilio account (or subaccount) that owns the number. A token from a different account will not validate.

Never put real credentials in source files, ZIPs, READMEs, chat or a public repository.

## 5. ElevenLabs agent and tools
Create an agent with `docs/AGENT_PROMPT.md` as its system prompt and add two server (webhook) tools:

- `lookup_delivery` — `POST {PUBLIC_BASE_URL}/tools/lookup`, JSON body `{ "reference": string }`.
- `record_dispatch_decision` — `POST {PUBLIC_BASE_URL}/tools/decision`, JSON body `reference` (string), `expected_revision` (integer), `action` (`confirm` | `request_change`), `requested_window` (string, optional), `explicit_confirmation` (boolean).

Both send `Authorization: Bearer <DEMO_TOOL_TOKEN>` from the workspace secret.

## 6. Twilio number
On a number you control, set Voice → *A call comes in* → Webhook → `{PUBLIC_BASE_URL}/twilio/inbound`, HTTP POST. Before exposing a number publicly, set spend and rate limits and check data-retention settings in Twilio and ElevenLabs.

The Worker validates the signature, calls `https://api.elevenlabs.io/v1/convai/twilio/register-call` with the agent ID and the From/To numbers, and returns the TwiML that ElevenLabs sends back (a `<Connect><Stream>` to a WebSocket). Twilio then streams the call audio to the agent with Media Streams.

## 7. Smoke tests
1. `GET /health` → telephony and tools configured.
2. Unsigned `POST /twilio/inbound` → `403 invalid_twilio_signature`.
3. Call the number, ask for an unused reference (for example `DEMO-010`), confirm or request a change, and watch the board update.

## Local tests
`npm test` (Node.js 22.13+). Uses a SQLite shim for D1 and a mocked ElevenLabs response.

## References
- https://developers.cloudflare.com/d1/get-started/
- https://developers.cloudflare.com/d1/worker-api/
- https://developers.cloudflare.com/workers/configuration/secrets/
- https://elevenlabs.io/docs/eleven-agents/phone-numbers/twilio-integration/register-call
- https://www.twilio.com/docs/voice/media-streams
- https://www.twilio.com/docs/usage/security#validating-requests
