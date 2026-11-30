# Hisab Saathi — 3-Minute Demo Script

**Target Duration:** ~2 minutes 45 seconds (fits comfortably under 3 minutes)  
**Pre-flight Setup:**
- Start the app (`docker compose up --build` or `npm run build && npm start`) and open `http://localhost:3001`.
- Click **రీసెట్ • Reset** so the 5 seeded customers start cleanly (`Lakshmi ₹900`, `Ravi ₹600`, `Sita ₹600`, `Anil ₹350`, `Venkat ₹200`).
- **Rule:** Never present **Scripted Demo** clicks or typed text as live voice recognition. State clearly when using live mic vs. text fallback.

---

## 0:00 – 0:25 | Problem & Main Screen
- **Show:** Mobile-first Telugu-first screen (`http://localhost:3001`, mobile viewport or phone).
- **Narration:**  
  *"Kirana shop owners in Telangana and Andhra Pradesh manage daily credit, repayments, sales, and expenses while customers wait at the counter. Typing into forms breaks their flow. Hisab Saathi lets a shopkeeper speak naturally in Telugu-English code-mixed speech — and never saves anything until it reads back and gets confirmation."*
- **Point out:** Capability status pills (offline-capable local ledger/parser vs. browser-dependent `te-IN` speech recognition) and the 5 seeded customer balances (Lakshmi currently owes the most at ₹900).

## 0:25 – 1:00 | Live Two-Transaction Voice Entry & Split
- **Action:** Tap **మాట్లాడండి (te-IN) • Tap to Speak** (if live `te-IN` mic works on the test browser; otherwise explicitly switch to text fallback and state so).
- **Speak:** `"Ravi account-lo 300 add cheyyi, Sita 200 tirigi ichchindi"`
- **Show:**
  1. The live transcript box displaying the actual recognized speech.
  2. **Review Batch (2)** showing Ravi's ₹300 **Credit** and Sita's ₹200 **Payment** — while main customer balances below remain **unchanged** (Ravi ₹600, Sita ₹600).
  3. The visible **Readback** banner and Telugu TTS reading both entries aloud.

## 1:00 – 1:35 | Amount Correction & Fresh Readback
- **Action:** When confirmation listening starts (or by tapping **Listen "Avunu"** / using the text input), give a correction:
- **Speak / Enter:** `"300 kadu, 500"`
- **Show:**
  - Draft count stays **2** (no duplicate transaction created).
  - Ravi's draft amount updates from ₹300 to **₹500**; Sita stays ₹200.
  - The app automatically triggers a **fresh Readback** (`Ravi credit ₹500 | Sita payment ₹200`) before allowing confirmation.
  - *(Optional 5-second mention:)* Show the **Edit** button on a draft card to note tap-to-edit also forces fresh readback.

## 1:35 – 2:05 | Voice Confirmation (`"avunu"`) & Ledger Update
- **Action:** While the state badge shows **Listening for "Avunu"**, say `"avunu"` (or `"అవును"`). *(If mic is unavailable/blocked in the recording environment, tap the **Confirm** fallback button and note it clearly.)*
- **Show:**
  - Pending drafts panel closes with `"2 transaction(s) confirmed and saved."`
  - **Customer Balances** update immediately: **Ravi** increases ₹600 → **₹1,100**, **Sita** drops ₹600 → **₹400**.
  - **Confirmed History** shows both newly saved entries.

## 2:05 – 2:30 | Ledger Query (`"Who owes me the most?"`)
- **Action:** Tap **చూడు • Ask** (or speak/type `"Who owes me the most?"`).
- **Show:** The top-debtor banner updates from Lakshmi (₹900) to **రవి (Ravi) అత్యధికంగా ₹1,100 బాకీ ఉన్నారు • owes the most**, computed directly from confirmed transaction history.

## 2:30 – 2:45 | Text Fallback & Closing
- **Action:** Briefly type `"Dukaan kharcha 250 diesel ki"` in the text fallback box, tap **Send** to show the keyless offline-capable deterministic parser works even without mic access, then tap **Cancel**.
- **Narration:**  
  *"Hisab Saathi runs completely keyless, validates every draft before saving, blocks duplicate confirmations, and works on mobile Chrome with full text and button fallbacks."*
