# హిసాబ్ సాథి • Hisab Saathi

**A mobile-first, Telugu-first voice bookkeeping assistant for kirana shop owners in Telangana and Andhra Pradesh.**

Built for the **Scaler × Wispr Flow Hackathon (Build for Bharat — Round 2: Livelihoods & Small Business)**.

---

## 1. Overview & Problem Being Solved

Small neighborhood *kirana* shopkeepers across Telangana and Andhra Pradesh track hundreds of daily micro-credit (*baaki* / *udhar*), cash repayments, counter sales, and shop expenses while serving customers simultaneously. Typing names and amounts into form-based apps or flipping through paper notebooks slows down checkout and introduces missed or wrong entries.

**Hisab Saathi** makes the core bookkeeping workflow voice-first in Telugu and Telugu-Hindi-English code-mixed speech:
- Speak a multi-transaction sentence once (e.g., `"Ravi account-lo 500 add cheyyi, Sita 200 tirigi ichchindi"`).
- Review structured drafts, fix mistakes by voice (`"300 kadu, 500"` or `"Ravi kadu, Anil"`) or tap-to-edit.
- Hear/read a back-check summary and confirm via a separate confirmation-listening state (`"avunu"` / `"అవును"`) or the **Confirm** button before anything is saved.
- Query balances naturally (`"Who owes me the most?"`).

---

## 2. Core Features & User Workflow

1. **Voice or Text Entry:** Captures `te-IN` speech via browser Web Speech API (with a live transcript banner) or accepts typed text fallback.
2. **Multi-Transaction Parsing:** Splits a single code-mixed sentence into validated structured drafts (`credit`, `payment`, `sale`, `expense`).
3. **Correction Loop:** Supports amount corrections (`"300 kadu, 500"`), customer corrections (`"Ravi kadu, Anil"`), and tap-to-edit. Every edit updates the pending draft in place (never creating duplicate entries) and triggers fresh readback.
4. **Readback & Separate Confirmation State:** Reads back pending drafts using Telugu TTS (`te-IN`) with visible bilingual text fallback, then enters a dedicated confirmation-listening state accepting `"avunu"`/`"అవును"` (confirm) or `"vaddu"`/`"వద్దు"` (cancel).
5. **Atomic & Deduplicated Persistence:** Commits multi-transaction batches atomically to `localStorage` with `requestId` deduplication enforced at both ledger and storage layers.
6. **Ledger-Derived Balances & Queries:** Computes balances exclusively from confirmed transaction history for 5 seeded demo customers (**Ravi, Sita, Lakshmi, Venkat, Anil**) and answers `"Who owes me the most?"`.

---

## 3. Architecture & Important Modules

Hisab Saathi runs as a **same-origin** React + Vite frontend and Node.js + Express backend (no CORS or external API keys required):

| Module | Purpose |
| :--- | :--- |
| [src/core/parser.js](src/core/parser.js) | Pure, offline-capable deterministic text parser for Telugu, Telugu-script, Hindi, and English code-mixed transactions, multi-transaction splitting, queries, confirmations, and draft corrections. |
| [src/core/ledger.js](src/core/ledger.js) | Pure ledger engine: seeds the 5 customers with realistic confirmed history, validates drafts, computes balances solely from confirmed history, answers `whoOwesMost`, and enforces `requestId` deduplication. |
| [src/core/storage.js](src/core/storage.js) | Separate `localStorage` persistence module storing only customers and confirmed transactions (never derived balances), with storage-layer `commitBatchToStorage` `requestId` deduplication. |
| [src/core/confirmationMachine.js](src/core/confirmationMachine.js) | Explicit state machine (`idle -> pending -> readback -> confirmation_listening -> confirmed \| cancelled`) ensuring voice confirmation is accepted only during active confirmation listening and edits force fresh readback. |
| [src/voice/speechRecognition.js](src/voice/speechRecognition.js) | Browser Web Speech API (`te-IN`) wrapper with interim/final transcripts and user-friendly error mapping. |
| [src/voice/speechSynthesis.js](src/voice/speechSynthesis.js) | Telugu TTS (`te-IN`) readback wrapper with safety timeout and bilingual visible text fallback. |
| [src/App.jsx](src/App.jsx) | Mobile-first Telugu-first UI with ≥48px touch targets, tap-to-edit controls, and clearly badged **Scripted Demo** prompts. |
| [server/index.js](server/index.js) | Express 5 server exposing `GET /api/health`, `POST /api/parse`, and serving the built `dist/` bundle on the same origin. |

---

## 4. Prerequisites & Local Setup

- **Node.js** `>= 20` (tested on `v24.15.0`) and **npm** (tested on `11.12.1`)

### Run Locally (Production Mode — Same Origin)
```bash
npm install
npm run build
npm start
```
Open `http://localhost:3001`.

### Run in Development Mode (Vite + Express Proxy)
Terminal 1 (Express API on `3001`):
```bash
npm start
```
Terminal 2 (Vite dev server on `5173` proxying `/api` to `3001`):
```bash
npm run dev
```

### Run Unit & Acceptance Tests
```bash
npm test
```
Runs `node --test tests/*.test.js` (29 automated tests covering code-mixed parsing, corrections, state machine guards, `requestId` deduplication, storage reset & reload persistence, Express routes, and the 7-step acceptance flow).

---

## 5. Docker Setup & Environment Variables (Keyless)

- **Environment defaults:** [.env.example](.env.example) documents the default `PORT=3001` and `HOST=0.0.0.0` values. The application does **not** automatically load `.env` files because `dotenv` is not installed.
- **Local overrides:** Pass overrides via shell environment variables or Node's `--env-file` option (for example, `node --env-file=.env server/index.js`).
- **Docker Compose behavior:** [docker-compose.yml](docker-compose.yml) currently specifies its own `PORT=3001` and `HOST=0.0.0.0` values under `environment:` and runs completely **without real API keys**.

To run with Docker once **Docker Desktop** (Linux engine) is running:
```bash
docker compose up --build -d
```
- App URL: `http://localhost:3001` (`3001:3001`)
- Healthcheck endpoint: `GET http://localhost:3001/api/health`
- Stop container: `docker compose down`
- **Verified Docker runtime checks:** Verified on **Docker Linux Engine `29.9.3`**: `docker compose up --build -d` built the Node 24 Alpine production image, started the container to `healthy` status with no `.env` or `.env.local` files or external API keys, served `GET /` (HTTP `200`), `GET /api/health` (HTTP `200`), and `POST /api/parse` (HTTP `200`, parsing Ravi ₹500 credit and Sita ₹200 payment), and stopped cleanly via `docker compose down`. *(Note: full browser UI E2E interaction was verified against the local production server rather than re-run inside the container.)*

---

## 6. Deliverables, Demo Instructions & Sample Commands

- **Pitch Deck (11 slides, PDF):** [docs/Hisab_Saathi_Pitch_Deck.pdf](docs/Hisab_Saathi_Pitch_Deck.pdf) (generated from [docs/pitch-deck.html](docs/pitch-deck.html))
- **3-Minute Demo Walkthrough:** [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md)

### Sample Code-Mixed Commands (Live Voice or Text Fallback)
- **Two transactions in one sentence:**  
  `Ravi account-lo 300 add cheyyi, Sita 200 tirigi ichchindi`
- **Amount correction:**  
  `300 kadu, 500`
- **Customer correction:**  
  `Ravi kadu, Anil`
- **Voice confirmation / rejection (while confirmation listening is active):**  
  `avunu` (or `అవును`) / `vaddu` (or `వద్దు`)
- **Shop sales & expenses:**  
  `Eroju total bikri 2,500 rupees` · `Dukaan kharcha 250 diesel ki`
- **Ledger query:**  
  `Who owes me the most?` · `andarilo ekkuva baaki evadu`

> **Note on Scripted Demo:** Sample prompt buttons in the UI are explicitly badged **Scripted Demo** and are never presented as live microphone transcription.

---

## 7. Speech Recognition, TTS & Keyless Operation

- **Offline-capable text parsing vs. browser-dependent speech:** The deterministic text parser (`src/core/parser.js`), state machine, and `localStorage` ledger work **100% locally and keyless**. In contrast, browser `SpeechRecognition` (`te-IN`) is not offline-safe and depends on the host browser's speech service and network connectivity.
- **Secure context requirement:** Mobile Chrome requires `https://` or `http://localhost` (e.g., via `adb reverse tcp:3001 tcp:3001`) to grant microphone permissions. Plain HTTP over a LAN IP blocks microphone access.
- **TTS & confirmation fallback:** Some mobile browsers block automatic `SpeechRecognition.start()` after async `speechSynthesis` playback without a fresh user tap. Hisab Saathi retains explicit **Listen "Avunu"** and **Confirm** buttons alongside visible readback text so every workflow completes reliably.
- **Text-input fallback:** When microphone permissions or `te-IN` speech models are unavailable, the text input bar runs the exact same parser, readback, confirmation, and ledger pipeline.

---

## 8. Known Limitations & Future Improvements

### Known Limitations
- **Numerals expected:** The deterministic regex parser expects digits (`500`, `2,500`, `₹750`); spoken Telugu number words (if a browser outputs words instead of numerals) are not yet normalized.
- **Live mobile Chrome mic testing pending:** Automated tests and headless Chromium (`360×800`, `390×844`, `768×1024`, `1366×768`, and `1920×1080`) verified the end-to-end UI, responsive layout, reset & reload persistence, and APIs against the local production server (while Docker verification covered container build, healthcheck, static frontend HTTP delivery, and `/api/health` + `/api/parse` APIs); live microphone `te-IN` transcription and physical Android Chrome audio testing still require a physical device with a microphone.
- **Prototype persistence:** Data is stored in browser `localStorage` per device rather than a multi-device database.

### Future Improvements
- Normalize spoken Telugu/Hindi/English number words (`vanda`, `eydu vandalu`, `hazaar`) into digits before regex parsing.
- Add optional server-side ASR/LLM fallback (only with explicit user opt-in and key management) for noisy kirana shop acoustics.
- Add WhatsApp/SMS payment reminder summaries and IndexedDB/cloud sync backup.
