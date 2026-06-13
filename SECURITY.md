# Security model — æpply

æpply is **local-first**: there is no backend, no account, and no server we
operate. Your résumé, API key, and history live only in your browser. This file
documents the threat model and the mitigations in place.

## Data & secrets

| Item | Where it lives | Leaves the device? |
|---|---|---|
| Résumé | `chrome.storage.local` | Only to *your* AI provider on a deep review, **PII-stripped** first |
| AI API key | `chrome.storage.local` | Only as a `Bearer` header to *your* configured endpoint |
| Companies list | `chrome.storage.sync` | No (Chrome sync only) |
| History / consent flag | `chrome.storage.local` | No |

- The **API key never enters the content script.** The content script asks the
  background `AEPPLY_HAS_AI` for a boolean; only the background SW reads the key
  and makes the network call.
- **PII (email, phone, links, address) is stripped** from the résumé before any
  LLM request (`lib/pii.js`).

## Threats & mitigations

- **DOM XSS / HTML injection** — All dynamic strings rendered into `innerHTML`
  pass through `escapeHtml()`; the AI response is escaped line-by-line in
  `formatAi()`. The company link is built with `textContent` + DOM APIs, never
  string-interpolated HTML.
- **Malicious URLs (`javascript:` / `data:`)** — Every outbound link is scheme-
  validated against `^https?://` before it's created. AI-supplied URLs are
  normalised and re-validated.
- **Prompt injection** — A hostile job description can't run code (output is
  escaped, never linkified). The system prompt instructs the model to treat the
  JD/résumé as data and ignore embedded instructions.
- **SSRF / arbitrary fetch** — The background only fetches (a) the bundled
  `companies.json` and (b) the user-configured AI endpoint. No web-page-supplied
  URL is ever fetched by the extension.
- **External messages** — `externally_connectable` is not set, so web pages
  cannot message the extension's background.
- **No `eval` / `new Function` / `document.write`** anywhere; MV3's default CSP
  forbids remote code on extension pages.
- **Orphaned context** — After a dev reload, the content script fails silently
  (`safeSend` guards every message) instead of leaking errors.

## Known tradeoffs

- `host_permissions` is broad (`https://*/*`) so the user can point BYOK at any
  OpenAI-compatible endpoint. This is only ever used for the user's *own*
  configured URL; pages cannot trigger arbitrary fetches.
- `chrome.storage.local` is not encrypted at rest (standard for extensions).
  Local malware with disk access could read it — same as any local file.
- A malicious/compromised AI provider could return a misleading careers link;
  it is scheme-checked but not domain-verified.

## Reporting

Found an issue? Open a private report rather than a public issue.
