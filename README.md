# KERN VoiceOps AI — Sandbox

A bilingual (Puerto Rican Spanish / English) voice assistant that turns a phone call into a structured, auditable delivery decision.

A caller dials a Twilio number, talks to an ElevenLabs conversational agent, looks up a delivery by reference, and either confirms the scheduled window or requests one of the offered alternatives. Each explicitly confirmed decision is written to Cloudflare D1 and shows up on a live dispatch board. A change request never moves the delivery; it is recorded as pending human review.

> **This repository is a sandbox.** It contains only synthetic records (`DEMO-001` to `DEMO-030`). It holds no customer data, no credentials and no production code.

## How it works

```
Caller ──PSTN──▶ Twilio Voice ──POST (signed)──▶ Cloudflare Worker  /twilio/inbound
                                                   │  1. verify X-Twilio-Signature (HMAC-SHA1)
                                                   │  2. POST ElevenLabs register-call
                                                   │  3. return the TwiML it gets back
                      ◀──── <Connect><Stream url="wss://…"/></Connect> ────┘
Twilio Media Streams ◀══ bidirectional audio (WebSocket) ══▶ ElevenLabs agent
                                                   │
ElevenLabs server tools ──POST + Bearer token──▶ Worker  /tools/lookup
                                                         /tools/decision ──▶ D1
Browser ──GET──▶ Worker  /   (dispatch board, auto-refresh 10 s)
```

Conversation and speech live in the agent. Validation, state and the audit trail live in the Worker. The agent can only read a record and request one state change; the Worker decides whether that change is allowed.

## What the backend enforces

- **Signed telephony only.** `/twilio/inbound` rejects any request whose `X-Twilio-Signature` does not match the configured public URL and auth token (constant-time compare).
- **Authenticated tools.** `/tools/*` require `Authorization: Bearer <DEMO_TOOL_TOKEN>`.
- **Explicit confirmation.** `/tools/decision` refuses any call without `explicit_confirmation: true`, a valid action, and (for a change) one of the offered windows.
- **Optimistic concurrency.** Each decision carries `expected_revision`; a single atomic `UPDATE … WHERE revision = ?` means two competing decisions produce exactly one winner. Retrying the same decision is idempotent.
- **One decision per record.** The sandbox allows one final decision per delivery and keeps the decision action and time in the row. There is no reset endpoint.
- **Fail closed.** Missing configuration returns 503; a failed agent registration returns a short "demo unavailable" TwiML and hangs up.
- **Minimal data.** The Worker does not store caller numbers or transcripts. It forwards only the From/To numbers that register-call needs.
- **Hardened responses.** `no-store`, `nosniff`, strict CSP, no framing, 16 KB request-body limit.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/` | none | Dispatch board (synthetic data) |
| GET | `/health` | none | `status`, `mode`, and whether telephony/tools are configured |
| POST | `/twilio/inbound` | Twilio signature | Voice webhook; returns Media Streams TwiML |
| POST | `/tools/lookup` | Bearer token | `{ "reference": "DEMO-001" }` |
| POST | `/tools/decision` | Bearer token | `{ reference, expected_revision, action: "confirm" \| "request_change", requested_window?, explicit_confirmation }` |

## Repository layout

```
src/worker.js                 Cloudflare Worker (no dependencies)
schema.sql                    D1 table + 30 synthetic deliveries (idempotent)
test/worker.test.mjs          Node test suite (SQLite shim for D1, mocked ElevenLabs)
docs/DEPLOY.md                Step-by-step deployment
docs/AGENT_PROMPT.md          System prompt and tool contract for the ElevenLabs agent
docs/twilio-media-streams-evidence.md   TwiML captured from a live test call (redacted)
wrangler.toml.example         Wrangler config template (placeholders only)
```

## Run the tests

Requires Node.js 22.13 or later (uses the built-in `node:sqlite`). No `npm install` needed.

```bash
npm test
```

The suite checks request validation, fail-closed behavior, competing decisions, idempotency, protected routes, Twilio signature calculation against Node's `crypto`, and the TwiML pass-through. It does not replace a real call.

## Deploy your own copy

Short version (full steps in [docs/DEPLOY.md](docs/DEPLOY.md)):

```bash
cp wrangler.toml.example wrangler.toml          # fill in placeholders
npx wrangler d1 create voiceops-sandbox-db      # paste the id into wrangler.toml
npx wrangler d1 execute voiceops-sandbox-db --remote --file=schema.sql
npx wrangler secret put TWILIO_AUTH_TOKEN
npx wrangler secret put ELEVENLABS_API_KEY
npx wrangler secret put DEMO_TOOL_TOKEN
npx wrangler deploy
```

Then:

1. **ElevenLabs:** create a dedicated agent with the prompt in `docs/AGENT_PROMPT.md` and two server tools, `lookup_delivery` → `POST {PUBLIC_BASE_URL}/tools/lookup` and `record_dispatch_decision` → `POST {PUBLIC_BASE_URL}/tools/decision`, both sending `Authorization: Bearer <DEMO_TOOL_TOKEN>` from a workspace secret.
2. **Twilio:** on a number you control, set *A call comes in* to Webhook, `POST {PUBLIC_BASE_URL}/twilio/inbound`.
3. Open `{PUBLIC_BASE_URL}/health`; it should report `telephony_configured: true` and `tools_configured: true`.

### Configuration

| Name | Type | Value |
|---|---|---|
| `DB` | D1 binding | Your sandbox database |
| `PUBLIC_BASE_URL` | var | Exact HTTPS origin of the Worker, no trailing slash (used for signature validation) |
| `ELEVENLABS_AGENT_ID` | var | Your sandbox agent's ID |
| `TWILIO_AUTH_TOKEN` | secret | Auth token of the Twilio account that owns the number |
| `ELEVENLABS_API_KEY` | secret | Restricted key with only the scope needed for register-call |
| `DEMO_TOOL_TOKEN` | secret | Long random string; the same value goes in the ElevenLabs secret |

## Test references

The sandbox ships 30 synthetic deliveries. Each one accepts **one** final decision (confirm or request a change) and there is no reset, so every tester should use a reference nobody has used yet.

| Range | Use |
|---|---|
| `DEMO-001` – `DEMO-003` | Already decided during development |
| `DEMO-004` | Reserved for the demo video |
| `DEMO-005` – `DEMO-030` | Free for testers and judges |

To add more, append rows to `schema.sql` and re-run it; existing rows are left untouched.

## Security notes

- Never commit `wrangler.toml`, `.dev.vars` or any real token; `.gitignore` excludes them.
- Use a dedicated agent, database and Worker for the demo, separate from anything in production.
- Caller ID can be spoofed. Do not use caller-ID allowlists to protect real data; this sandbox exposes only synthetic records.
- `explicit_confirmation` is set by the language model after the caller agrees. The backend validates the request shape but cannot verify speech, which is why change requests stay pending human review.
- Twilio and ElevenLabs may keep call audio and transcripts according to your account settings. Check them before public testing.
- For a public demo agent, set a daily call limit and a concurrency limit, a maximum call duration, and short retention (or no audio recording). If the ElevenLabs workspace sends post-call webhooks to other systems, override them on the demo agent so test transcripts stay out of those systems.
- Expose only a dedicated demo number. Do not route a demo through a line that also serves real callers.

## License

[MIT](LICENSE)
