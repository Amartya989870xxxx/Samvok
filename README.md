# Samvok · संवोक

**A voice-first, multilingual business assistant for Indian shops.** A Tamil-speaking customer and a Hindi-speaking shopkeeper talk to each other through Samvok, which translates both ways and answers from the shop's real inventory. **SAM, the Samvok Assistant Manager**, guides the people running the shop: it opens screens, explains how things work, reads stock and orders from the database, and prepares inventory changes that the owner confirms.

Built for the Scaler × Wispr Flow hackathon around one complete retail workflow: a clothing store.

---

## Quick start (Docker)

```bash
cp .env.example .env      # optional: add SARVAM_API_KEY, GEMINI_API_KEY/GEMINI_MODEL, GROQ_API_KEY/GROQ_MODEL
docker compose up --build -d
# open http://localhost:3000
```

- **Keys are optional.** Docker Compose passes `.env` to the backend only (it is never baked into the image or the browser bundle). Without keys Samvok still starts: voice is shown as *unavailable* (the device's own speech recognition is used where supported, and typing always works), messages in another language are shown untranslated and handed to the shopkeeper, and SAM uses Samvok's own rules. Nothing is ever translated or transcribed by guesswork.
- **Provider status is real.** At startup the server makes a few small requests to each configured provider and logs the outcome (`docker compose logs samvok`). The app shows *connected* only after a request has succeeded, *unavailable* with the real error when it fails, and *configured, not yet checked* in between. Owner → **AI & voice** → **Test connections** re-runs the check. Set `PROVIDER_STARTUP_CHECK=false` to skip the startup check.
- **Changed `.env`?** Restart: `docker compose up -d --force-recreate` (Docker) or restart `npm run dev`. A running server does not re-read `.env`.
- **A new database is empty.** No store, products, orders or statistics are invented. Open the site, press **Go to Dashboard → Set up the shop**, and the guided setup creates your shop, owner account and products.
- The database is kept in the `samvok-data` Docker volume. **Existing databases are migrated in place**, never wiped: shops created by earlier builds keep their data and their shared PIN until the owner creates a personal account.
- The image build typechecks the project and runs the full test suite. If a test fails, the build fails.

**Clearing business data** (keeps the schema, migration history and indexes, and writes a backup first):

```bash
docker compose exec samvok node dist/server/reset-business-data.js --confirm   # Docker volume → backup in /data/backups/
npm run data:reset -- --confirm                                               # local data/samvok.db → backup in data/backups/
```

Without `--confirm` the command only explains what it would do. `docker compose down -v` also works but deletes the whole volume without a backup.

## Local development

Requires **Node.js 22.13 or newer** (Samvok uses the built-in `node:sqlite` with FTS5, so there are no native modules).

```bash
npm install
npm run dev          # API on :3001 (tsx watch) + Vite on :5173 with /api proxied
# open http://localhost:5173
```

Production-style run without Docker: `npm run build && npm start` (http://localhost:3000).

Other scripts: `npm test`, `npm run typecheck`, `npm run db:reset` (deletes `data/samvok.db`; the next start shows setup again).

---

## Routes and modes

| Path | What it is |
|---|---|
| `/` | Landing page. **Go to Dashboard** leads to `/modes`. **Talk to SAM** opens the assistant. |
| `/modes` | Choose who is using the device: **A. Customer**, **B. Shopkeeper**, **C. Owner**. |
| `/about` | The product story, with a privacy-enhanced YouTube embed (`VITE_YOUTUBE_VIDEO_ID`, placeholder until set). |
| `/setup` | First-run guided setup (only while the database has no shop). |
| `/customer`, `/customer/order` | Customer mode: language choice, push-to-talk, recommendations, order review and confirmation. |
| `/shop` | Shopkeeper mode (staff PIN): live translated conversation, voice replies, product lookup, discount approvals, orders to hand over. |
| `/owner?tab=…` | Owner mode (owner PIN): overview dashboard, inventory, orders, approvals, employees, policies & FAQs, settings, AI & voice, activity log. |

Links from earlier builds (`#/customer`, `#/shop`, `#/owner`) redirect to the new paths.

## First-run setup

Eight short steps, each with plain instructions SAM can read aloud (**Read aloud**). Text fields have a microphone for dictation. PIN fields never accept voice.

1. Business (name, description, address, phone, opening hours) 2. Owner account (name + PIN, typed twice) 3. Main customer language 4. Shopkeeper language 5–6. Products with price and stock (each size is a line; skippable) 7. Discount limit, who may approve, low-stock warning level 8. Employees (optional, each with their own PIN), then **Check and finish**.

Setup runs in one transaction. If anything is invalid, nothing is saved. It then signs the owner in and opens the dashboard.

## Walkthrough for a recording (≈5 minutes, fresh workspace)

1. `/` → **Go to Dashboard** → **Set up the shop**. Enter the shop name, owner name and a 6–8 digit owner PIN, the customers' language and the shopkeeper's language, a few real products (each size is a line, with price and stock), the discount limit, and a shopkeeper with their own PIN. Finish: Owner mode opens on the dashboard with your real figures.
2. Owner → **AI & voice** → **Test connections**: Sarvam, Gemini and Groq show their real status.
3. **Talk to SAM**: "How many shirts do I have?" (answered from SQLite), "Add 20 blue shirts at ₹450 each" (SAM asks one question at a time, reads the change back and waits for **Confirm**), "Take me to inventory".
4. Open `/customer` on the counter tablet and choose a language. Ask about a product by voice: SAM answers automatically from your stock, labelled *SAM · automatic reply*.
5. Open `/shop` in another window and sign in as the shopkeeper: each customer message shows the translation and the original separately. Ask the customer side something SAM can't answer (for example, about parking): the counter shows **Shopkeeper response required**; reply by voice or text.
6. Ask for a discount; approve it at the counter; review and confirm the order on the customer screen; mark it handed over. Owner → **Overview** now shows the sale.

---

## Design system

Central tokens in `client/src/index.css` (`:root` and `[data-theme="dark"]`). Components use semantic names, never raw colours:

| Role | Light | Dark |
|---|---|---|
| Canvas / surfaces / text | `#FFFFFF` / `#111827` | `#090909`, `#111111`, `#191919` / `#FFFFFF`, secondary `#BDBDBD` |
| Primary navigation and actions | `#1D4ED8` (tint `#DBEAFE`) | `#F97316` with a subtle orange gradient (`#FDBA74` light, `#C2410C` dark) |
| SAM and important interactions | `#F97316` | `#F97316` |
| Attention | `#FACC15` | `#FDBA74` |
| Destructive warnings | `#DC2626` | `#EF4444` |

The dark theme contains no blue at all. Text on coloured surfaces uses the matching "on" colour (for example dark text on orange) to keep contrast. The light/dark switch is in every header. The choice is saved on the device and applied before first paint, and the system setting is used until you choose. The base font is 17px. Buttons are at least 40–56px tall, every icon button has a label, focus rings are visible, and the reduced-motion preference is respected. Layouts are responsive for phone, tablet and laptop.

## SAM — Samvok Assistant Manager

Available on every screen: a floating **Talk to SAM** button, or a header button on the customer and counter screens. The panel shows status (Ready / Listening / Thinking / Speaking), a transcript, an action summary, sources, how the request was understood, how the reply was spoken, a mute toggle and a **Stop** control.

- **Voice**: the same pipeline as the rest of Samvok. Sarvam Saaras is used when configured, including for public visitors via a short-lived voice-only token (`POST /api/sam/session`, rate-limited, grants no business data). Otherwise browser recognition is used, or typing. Replies are spoken with Sarvam Bulbul when configured, otherwise with an installed browser voice. The panel says which voice spoke, or why nothing was spoken.
- **First visit**: a small welcome card offers a one-minute **guided tour** (welcome → modes or setup → customer → shopkeeper → owner → "ask me anything"), read aloud unless muted.
- **No always-on listening.** SAM listens only while its microphone button is active. Hands-free "Hey SAM" wake-word detection is a future capability that needs explicit microphone consent and privacy controls. It is not implemented, and the UI says so.
- **Commands** (deterministic rules, optionally helped by an AI model; see below): *Take me to inventory · Help me add a product · How many shirts are available? · Show today's orders · Which products are running low? · Any pending discount requests? · Explain how to approve a discount · Add 20 blue shirts size M at ₹450 each · Give me a tour.*
- **Safety for business changes**:
  - "Add N … at ₹P" becomes a **proposal**. SAM reads it back with structured details (product, SKU, stock before → after, price before → after) and nothing changes until **Confirm**.
  - Only the **owner** can create or confirm proposals, and only the owner who asked. Proposals expire after 10 minutes, can be used once, and are re-applied against current data inside a transaction.
  - Proposal creation, confirmation and cancellation are audited.
  - When details are missing or ambiguous, SAM asks for them: which size, which colour, or for a new product its colour, size and price.
  - The quantity is only taken from the words "add N …", so a PIN or price is never read as a quantity.
- **Permissions**: stock questions are public, because customers see stock anyway. Orders, low-stock warnings and approvals are staff-only. Inventory changes are owner-only. Saying "I am the owner" grants nothing.

## SAM knowledge (lightweight retrieval)

`server/src/sam/knowledge.ts` indexes three sources in a SQLite **FTS5** table (porter stemming, bm25 ranking, titles weighted higher):

1. Built-in guides describing how Samvok actually works (`server/src/sam/guides.ts`).
2. The shop's details from Settings (name, address, phone, hours, discount policy).
3. Policies, FAQs and shop information the owner writes under **Owner → Policies & FAQs**.

SAM answers "how do I…" and policy questions from the best relevant document and names it ("From: Returns and exchanges · shop policy"). With no relevant document it says so. **Retrieval never answers questions about products, prices, stock or orders**: those always come from SQL queries. No vector database is used; the corpus is small and FTS5 is enough.

## AI reasoning providers

`server/src/reasoning/` is a provider abstraction used only to *interpret* SAM requests.

| Order | Provider | Configuration | Request format |
|---|---|---|---|
| 1 | Google Gemini | `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.8-flash`) | `POST /v1beta/models/{model}:generateContent`, `x-goog-api-key`, `responseMimeType: application/json` + `responseJsonSchema` |
| 2 | Groq | `GROQ_API_KEY`, `GROQ_MODEL` (no default; choose one your account can use) | OpenAI-compatible `/chat/completions`, Bearer key; strict `json_schema` on `openai/gpt-oss-20b`/`-120b`, otherwise JSON mode |
| 3 | Samvok rules | always available | deterministic interpreter (`server/src/sam/interpret.ts`) |

- Groq is tried **only** after a retryable Gemini failure: 429, 500, 502, 503, 504, timeout or network error. A malformed request (400), rejected key (401/403), billing problem (402) or invalid output is never silently retried elsewhere. SAM falls back to its rules and shows the reason, for example "Understood with Samvok rules (gemini HTTP 403: …)".
- Model output must match a strict schema. It is validated again on the server: allowed tools and destinations only, sane quantities and prices, and cited sources must be documents actually retrieved. Anything else is rejected.
- The model cannot change prices, invent products, modify inventory, approve discounts, confirm payments or bypass sign-in. It only picks a tool; Samvok's services execute it with permission checks and SQL.
- Data sent to the model: the request, the current screen, the role, product category and colour names, and retrieved help text. **No** customer conversations, prices, stock, orders or keys.
- The owner can switch SAM to **rules only** (no model calls) under **Owner → AI & voice**, which also shows each provider's configured model and the real outcome of its last call.
- Samvok never changes your billing plan or assumes a model is free. Check quotas in Google AI Studio and the Groq console.

---

## Voice providers

| Capability | Sarvam configured | Without Sarvam |
|---|---|---|
| Speech → text | **Saaras v4** (`POST /speech-to-text`, `model=saaras:v4`). The speaker's language is sent as `language_code`; `unknown` asks Saaras to detect it. `mode=transcribe` for English, `mode=codemix` for Indian languages (override with `SARVAM_STT_MODE`). `keyterms` from the live catalogue. Mono capture with echo cancellation, noise suppression and auto-gain (≤15 s); stops after speech ends and is not uploaded when silent | Browser `SpeechRecognition` where supported. Otherwise typing |
| Translation | Sarvam `POST /translate` (`sarvam-translate:v1`) | **Unavailable**: the original words are shown, marked untranslated, and handed to the shopkeeper. Never guessed |
| Text → speech | **Bulbul v4 Flash** (`model=bulbul:v4-flash`); Malayalam/Odia use `bulbul:v3` with speaker `shubh` | Browser `speechSynthesis`, only if a voice for that language is installed; otherwise text only, with a note |

Owner → **AI & voice** shows the real result of the most recent Sarvam call per capability (or "not called since the server started"). Browser speech output is labelled as the device's voice and never presented as Sarvam. A scripted phrasebook exists only as a fixture for automated tests (`testPhrasebook`), never in production.

### Checking the real providers

```bash
npm run verify:providers                 # small real requests through Samvok's adapters; prints outcomes only
npm run verify:providers -- --only=groq  # one provider
npm run test:live                        # real-network test suite (needs keys; not part of npm test)
npm run check:secrets                    # no key value in the client bundle or in files git would commit
```

### Enabling real Sarvam voice

1. Create a key at <https://dashboard.sarvam.ai>.
2. `cp .env.example .env` and set `SARVAM_API_KEY=…`.
3. `docker compose up --build` (locally, `npm run dev` / `npm start` also read `.env`).
4. Check `curl localhost:3000/api/health` → `"sarvamConfigured": true`. Then make one spoken request and one spoken reply, and confirm **AI & voice** shows successful last calls.

### Enabling Gemini / Groq for SAM

Set `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`), plus `GROQ_API_KEY` and `GROQ_MODEL` for the fallback, then restart. `GET /api/health` → `reasoning.gemini.configured: true`. Ask SAM something; its reply footer says "Understood with Gemini (…)" or names the fallback reason.


## Conversation handling at the counter

Every customer message is handled in one of these ways, stored with the message and shown to staff:

| Handling | When | Customer sees | Counter shows |
|---|---|---|---|
| Automatic reply | Product availability, price, sizes, colours, stock, budget searches, recommendations, answered from SQLite | the answer, labelled *SAM · automatic reply* | *SAM answered* |
| Clarification | SAM needs one detail (which colour or size, or "did you mean…?") | one question | *Clarification required* |
| Routed for approval | Discount requests | "I have asked the shopkeeper" | *Shopkeeper response required* + the approval card |
| Awaiting confirmation | Order ready for review, "Shall I add one?" | Confirm prompt | *Awaiting customer confirmation* |
| Needs the shopkeeper | Anything SAM can't answer from the shop's data, or can't translate | "I have passed your question to the shopkeeper" (once, not repeated) | *Shopkeeper response required* on the message and the banner |

An unrelated question ("do you have a washroom?") is never answered from the previous product's context. Original words and translations are labelled separately. Discount and order decisions stay with the backend rules and authorised staff.

## Speech understanding

- **Keyterms.** Each Sarvam request sends up to 50 catalogue terms of at most 64 characters each, the documented Saaras v4 limits. They include categories, sizes such as XL, material words like leather, colours, product names, and product names in the speaker's language. They come from active products only and change with the inventory. Single-letter sizes are left out. The catalogue has no brand field, so no brands are sent. Sarvam documents keyterms as a bias, not a guarantee.
- **Transcript normalisation** (`server/src/conversation/normalize.ts`). This applies to speech only; typed text is taken as typed.
  - A small table of known mishearings, each active only if the catalogue sells the target, plus edit-distance matching against catalogue words. Examples: "laser jacket" → leather jacket, "genes" → jeans, "Excel size" → XL size, "jaket" → jacket.
  - Digits, quantities and prices are never changed. Common English words close to catalogue words ("back", "short", "great") are never "corrected".
  - Ambiguous readings are only asked about, never applied: "excel" without "size", "two excel" (2 × XL or XXL), "kurt" (kurta or kurti). The reply shows what was heard.
  - A corrected question is answered, with a note such as *(I understood "laser jacket" as "leather jacket".)*.
  - A corrected request that would change the basket, ask for a discount or prepare the order is never acted on. Samvok asks "Did you mean …? Say yes to confirm". The interpretation waits one turn for a plain "yes"; a low-confidence "yes" doesn't count.
- **Context.**
  - "Show me other options" lists only styles not already shown in the conversation. If none are left within budget, it offers the ones above budget. If there are none at all, it says so.
  - "I want an XL" checks XL for the product being discussed. With several styles, it lists which have XL and which don't, with real in-stock sizes. With one style, it confirms availability and asks before adding.
  - "Any colour", "any size" and "no budget" clear those preferences.
  - Switching to a different product line drops the earlier budget and occasion.
  - With no context, Samvok asks which product.

## Recommendations

Asking for advice ("recommend a jacket under ₹2,000", "suggest something for a wedding") runs a deterministic recommender over the real `products` table (`server/src/conversation/recommender.ts`). No LLM, no network, no extra tables.

- **Hard requirements:** active, in stock, the requested category, and the budget (inclusive).
- **Scored preferences (0–100):** category 30, budget 20, colour 15, size 15, intended use 10, stock depth 10. Only criteria the customer actually stated, plus stock, count toward the total, so an unstated preference never lowers a score. Ties go to the cheaper product.
- **Explanations:** each pick lists the reasons behind its score, built from hand-written en/hi/ta templates and real values ("₹1,899 is within your ₹2,000 budget", "size XL is not in stock (available: M, L)"). A preference that is not met is stated, not hidden.
- **Intended use** (formal, casual, wedding, festive, winter) is derived in code from the category and product name (for example sarees → wedding/festive, jackets → winter). It is a rule of thumb, not stored product data.
- **Nothing fits:** the reply says why (category out of stock, cheapest real price above the budget, nothing suited to the occasion) and offers real in-stock alternatives, each with its own explanation.
- A recommendation never changes the basket, discounts, orders or stock.

---

## Project structure

```
Samvok/
├── Dockerfile · docker-compose.yml · .dockerignore · .env.example
├── shared/            types.ts (API DTOs), languages.ts, money.ts (paise), vad.ts (voice activity detection)
├── server/src/
│   ├── index.ts · app.ts · config.ts · context.ts
│   ├── db/            schema.ts (v1), migrations.ts (forward-only, in place), connection.ts, reset.ts
│   ├── middleware/    auth (staff roles, customer token, SAM voice token), errors, rateLimit
│   ├── routes/        system (health, store, setup), auth, products, voice, conversation, commerce, business (dashboard, employees, knowledge, SAM)
│   ├── services/      store, inventory, pricing, sessions, discounts, orders, auth (accounts, PIN hashing), analytics, audit, samGuests
│   ├── conversation/  intent.ts, templates.ts, conversationService.ts, recommender.ts, normalize.ts, vocabulary.ts
│   ├── sam/           samService.ts, interpret.ts (tools, schema, deterministic rules), knowledge.ts (FTS5), guides.ts
│   ├── reasoning/     providers.ts (Gemini, Groq), reasoningService.ts (fallback chain)
│   ├── voice/         sarvamProvider.ts, voiceService.ts, types.ts (phrasebook.ts / demoProvider.ts: test fixture only)
│   └── db/businessReset.ts · db/reset-business-data.ts (backup + clear business data)
├── scripts/           verify-providers.ts, check-secrets.ts
├── server/test/       Vitest + Supertest; fixtures/demoStore.ts is the only demo data (tests only)
└── client/src/
    ├── App.tsx · index.css (design tokens) · main.tsx
    ├── pages/         LandingPage, ModesPage, AboutPage, SetupPage, CustomerPage, OrderPage, ShopPage, OwnerPage, owner/*
    ├── components/    sam/ (SamDock, SamPanel, tour), AppHeader, ThemeToggle, PinLogin, VoiceField, OrdersPanel, DiscountCard, MicButton, …
    ├── voice/         browserProvider.ts, sarvamClient.ts (MediaRecorder + VAD), index.ts
    └── lib/           api.ts, router.ts (History API), theme.ts, hooks.ts, i18n.ts
```

A **modular monolith**: one Express process serves `/api/*` and the React app on port 3000. Business rules live in `services/`, and every price or stock change goes through them inside a SQLite transaction.

## API

| Method & path | Who | Purpose |
|---|---|---|
| `GET /api/health` | public | DB, voice, reasoning and setup status (no secrets) |
| `GET /api/setup/status` · `POST /api/setup` | public (only while not set up) | First-run setup → owner token |
| `POST /api/setup/owner-account` | owner via shared PIN | Replace the shared PIN with a personal owner account |
| `GET /api/store` · `PATCH /api/store` | public · owner | Store details (null before setup) · settings, discount rules, SAM mode |
| `POST /api/auth/login` · `/logout` · `GET /me` | public · staff | PIN → bearer token with role (lockout after 5 failures) |
| `GET /api/products` · `POST` · `PATCH /:id` | public · owner · owner | Inventory (SKU generated when omitted) |
| `GET /api/dashboard` | owner | Figures from SQL aggregates |
| `GET/POST/PATCH /api/staff-accounts` · `GET /api/permissions` | owner · public | Employees and PINs · role matrix |
| `GET/POST/PATCH/DELETE /api/knowledge` · `GET /api/knowledge/search?q=` | owner · public | Policies/FAQs · retrieval |
| `POST /api/sam/session` · `POST /api/sam/turn` · `GET /api/sam/status` | public | Voice-only visitor token · ask SAM · provider status |
| `POST /api/sam/proposals/:id/confirm` · `/cancel` | owner (who asked) | Apply or drop a SAM change |
| `POST /api/voice/transcribe` · `/speak` | customer / staff / SAM visitor | Sarvam STT/TTS, or `503 PROVIDER_NOT_CONFIGURED` |
| `POST /api/voice/translate` | customer / staff | Translation |
| `POST /api/conversation/sessions` · `GET/PATCH /:id` · `PUT /:id/cart` · `POST /turn` · `GET /active` | customer / staff | Customer conversation |
| `POST /api/discount-requests` · `GET` · `POST /:id/decision` | customer · staff · staff (shopkeepers only if allowed) | Discounts, enforced against the store maximum |
| `POST /api/orders` · `GET` · `GET /:id` · `PATCH /:id/status` | customer · staff | Orders (explicit confirmation, price-change check) |
| `GET /api/audit-logs` | owner | Activity log |

## Security and permissions

- **Accounts and roles.** Setup creates an owner account. Owner PINs are 6–8 digits and owner sessions last 8 hours; shopkeeper PINs are 4–8 digits and sessions last 12 hours. Every PIN is stored as a salted **scrypt** hash and is unique per active person. Five wrong PINs from one address cause a 60-second lockout. Changing a PIN, the role, or deactivating someone signs them out everywhere. The shop always keeps at least one active owner.
- **Server-enforced permissions.** Owner only: products and prices, store settings and discount limit, employees, knowledge base, dashboard, activity log, SAM changes. Staff (owner or shopkeeper): counter screen, orders, discount decisions (shopkeepers only if the owner allows). Customers: their own conversation only.
- **Shops from earlier builds** keep using the shared `OWNER_PIN` (demo default `2468`) until the owner creates an account, after which the shared PIN and its sessions stop working. A new shop never uses the shared PIN.
- **Voice is never authentication.** Spoken claims grant nothing (tested).
- **Still small-shop security, not production-grade:** PINs (no passwords or MFA), bearer tokens in localStorage, in-memory rate limits, and first-run setup claimable by whoever opens it first on a fresh install.
- API keys exist only on the server. The SAM visitor token allows speech endpoints only, with a tighter rate limit.
- Audit log: sign-ins (including failures), store creation and settings, product changes, employees, discounts, orders, and SAM proposals.

---

## Tests

```bash
npm test
```

278 tests in 16 files (Vitest + Supertest, in-memory SQLite; demo data lives only in `server/test/fixtures/demoStore.ts`). The image build runs them too. Real-network checks are separate: `npm run test:live` (9 tests).

- `conversation-handling.test.ts`: automatic answers versus hand-over, no stale product context, no repeated hand-over message, shopkeeper replies, the four states, prices read live from SQLite, no demo content in a production configuration, SAM's short answers ("2,499 rupees" → ₹2,499).
- `business-reset.test.ts`: backup first, every business table emptied, schema/indexes/migration version kept, built-in guides kept, onboarding afterwards, nothing recreated on reopen.

- `onboarding.test.ts`: a fresh database is empty and reports setup required. Setup is transactional, cannot run twice, and hashes PINs. Shows real zeros. Shopkeeper versus owner permissions on every protected route. Shopkeeper discount permission. Unique PINs, last-owner guard, deactivation signs out. A spoken owner claim. Migrating a v1 database keeps its data. Shared-PIN retirement.
- `sam.test.ts`:
  - Deterministic understanding of each listed command. A PIN or price is never read as a quantity. Stock answered from SQL.
  - Staff-only answers. Guide and policy citations. An honest "no guidance".
  - Proposals: read-back, confirm, single use, audit, cancel, expiry, owner-only, new-product requirements.
  - Speech corrections. FTS5 ranking and owner edits.
  - **Gemini → Groq → rules**: request shapes, keys never exposed, 429/503/timeout falls back to Groq, 400/402/403 is not retried, invalid model output is rejected, models cannot cause changes, rules-only mode, no calls without keys.
  - SAM visitor token limits.
- `recommender.test.ts`, `normalize.test.ts`, `voice-conversation.test.ts`, `vad.test.ts`, `conversation.test.ts`, `intent.test.ts`, `pricing.test.ts`, `inventory.test.ts`, `discounts.test.ts`, `orders.test.ts`, `voice.test.ts`, `api.e2e.test.ts`: the earlier suites (recommendations, speech normalisation, budgets, pricing, stock, discounts, orders, Sarvam request shapes, the full Tamil↔Hindi sale over HTTP).

Browser flows (fresh-session onboarding, adding a product through Inventory, provider status, SAM's one-question-at-a-time proposal, customer mode without admin navigation, automatic reply versus hand-over at the counter, dark theme without blue, mobile layouts) were checked in headless Chrome against the production build. They are not part of `npm test`.

## Known limitations

- **Gemini**: the key is accepted, but during final testing `gemini-3.8-flash` (and `gemini-3.6-flash`) returned HTTP 503 "high demand" and then HTTP 429 "quota exceeded" for this key, so no successful Gemini reasoning call has been observed yet. SAM falls back to Groq automatically (verified with real calls). Check the key's quota in Google AI Studio.
- **Speech accuracy with real microphones** in a noisy shop, and the voice-activity heuristic, are not verified; real Saaras recognition was verified with Bulbul-generated audio (English, Tamil codemix, Hindi auto-detect). Browser recognition cannot use keyterms.
- SAM's own replies are written in English and translated with Sarvam when available. Customer-facing replies have hand-written en/hi/ta templates; other languages use Sarvam translation.
- SAM's rules cover the commands listed above, not open conversation; AI providers broaden phrasing, not capabilities. Retrieval is keyword-based (FTS5).
- "Today" uses a fixed UTC offset (`STORE_UTC_OFFSET_MINUTES`, default India +5:30). Single store, single counter, 2-second polling.
- PIN sign-in suits a small counter, not production banking-grade security; first-run setup can be claimed by whoever opens a fresh install first. No payments, no hands-free wake word.
