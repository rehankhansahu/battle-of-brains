# Battle of Brains 2026 — Comprehensive QA, Performance & Security Audit Report

**Audit Date:** 2026-12-04  
**Environment Tested:** Local isolated Express 5 + built React 18 / Vite (`Quiz/dist`) on `http://127.0.0.1:5055` and `http://127.0.0.1:5056` with `DATABASE_URL=""` (`local_json` mode; production `battleofbrains-4oqp.onrender.com` and Neon PostgreSQL untouched).  
**Source Code Rule:** Read-only audit — zero application source files were modified; `Quiz/data/database.json` was restored cleanly from backup after testing.

---

## 1. Executive Summary

| Suite | Executed | Passed | Failed / Flagged | Notes |
| --- | ---: | ---: | ---: | --- |
| Automated Node API, Load & Security Suite (`e2e_audit.mjs`) | 60 | 46 | 14 | 7 failures are genuine bugs/security gaps (`rulesAccepted`, no brute-force rate limit, unauthenticated `/api/auth/reset-password`, unauthenticated dead routes `/buzzer/press`, `/teams/all`, `/retake/check`, key lookup `bcrypt` bottleneck). The other 7 flagged items were test-assertion shape mismatches (`PUT /api/competition` omits `details`, `POST /api/admin/quizzes` returns HTTP `200` with `computedState`, `quizHistory` returns `winners[]`, resume uses `submittedCount`, and option shuffling randomized Q0 before restart). |
| Supplementary Security Probes | 2 | — | 2 Critical | Confirmed unauthenticated `POST /api/documents/:id/decrypt` returns `HTTP 200` with default passkey `PROCTOR-PASSKEY-2026`, and `POST /api/auth/register-individual` returns HTTP `200` on invalid email `"not-an-email"` while leaking `adminEncryptedPassword` in the registration JSON payload. |
| Browser Subagent E2E UI Audit (`1280×800` & `390×844` mobile, Light/Dark themes, Chrome headless) | 4 modules | 4 passed functionally | 6 UI/UX bugs found | Zero JS console errors. Verified registration, validations, key login (top tab + bottom card + Student Portal + Sign-In modal), Forgot Password removal, all 8 Admin sidebar tabs, `.xlsx` import (28 questions), live quiz, 7/7 scorecard & PDF print trigger, and Quiz History round-trip. UI bugs found in `z-70` modal overlap, Dark-mode white cards, header clipping, double `<select>` chevrons, hash routing context, and hardcoded `/ 50` counter. |

---

## 2. Bugs Table

| ID | Severity | Page / Feature | Steps to Reproduce | Expected vs Actual | Location | Suggested Fix |
| --- | --- | --- | --- | --- | --- | --- |
| **BUG-01** | **Critical** | Legacy Forgot Password API (`POST /api/auth/reset-password`) | Send unauthenticated `POST /api/auth/reset-password` with `{ studentId, email, newPassword }`. | **Expected:** Removed (`404/410`) or require strong verification.<br>**Actual:** Returns `HTTP 200` and overwrites any student's password using only public Roll No + Email (no key or auth required). | `Quiz/server.js:4232-4257` | Remove `/api/auth/reset-password` and `/api/auth/recover-with-key` completely (since Forgot Password was intentionally replaced by 7-digit Key Login). |
| **BUG-02** | **Critical** | Encrypted Document Vault (`POST /api/documents/:id/decrypt`) | Send unauthenticated `POST /api/documents/<docId>/decrypt` with `{ passkey: "PROCTOR-PASSKEY-2026", userRole: "PROCTOR" }`. | **Expected:** `401 Unauthorized` without valid JWT + strict passkey.<br>**Actual:** Returns `HTTP 200` and decrypts vault file using client-supplied `userRole` and hardcoded fallback passkey. | `Quiz/server.js:11533, 11743-11795` | Require `authenticateJWT` + server-derived role verification, remove default `PROCTOR-PASSKEY-2026` fallback, and either remove vault routes (unused in UI) or enforce RBAC. |
| **BUG-03** | **High** | Quiz Timing Enforcement (`POST /api/quiz/finish`, `skip-question`) | Let `attempt.expiresAt` pass (or mark attempt `timed_out`), then call `POST /api/quiz/finish` with a batch `answers` array. | **Expected:** Reject late answers (`408`/`403`) once `expiresAt` or quiz `ENDED` passes, matching `/api/quiz/submit-answer`.<br>**Actual:** `/finish` line 7894 reconciles and grades late answers as long as status is not `terminated`/`cancelled`/`disqualified`, and `/skip-question` omits `expiresAt` and `ENDED` checks. | `Quiz/server.js:7820-7950` | Enforce `Date.now() <= new Date(attempt.expiresAt).getTime()` (with bounded network grace) and check `attempt.status === 'in_progress'` & `getQuizState(quiz) !== 'ENDED'` in both `/skip-question` and `/finish` batch reconciliation. |
| **BUG-04** | **High** | Brute-Force Protection (All Auth Endpoints) | Send 25+ rapid invalid requests to `/api/auth/login-with-key`, `/api/auth/login`, `/api/auth/unified-login`. | **Expected:** `HTTP 429` throttling / temporary lockout (especially critical for 7-digit `10^7` numeric key space).<br>**Actual:** All 25 attempts processed with `HTTP 401` and zero rate limiting. | `Quiz/server.js:2928, 3928, 3951, 4192` | Add per-IP + per-account rate limiting (`express-rate-limit` or sliding-window Map) + exponential backoff / temporary lockout after 5–10 failed attempts. |
| **BUG-05** | **High** | Registration Sensitive Field Leak & Reversible Passwords | Register via `POST /api/auth/register-individual` and inspect response `participant`; also call `GET /api/admin/participants-credentials`. | **Expected:** Never emit encrypted/recoverable password blobs to client on registration.<br>**Actual:** `sanitizeParticipantForClient` strips `passwordHash`, `resetKeyHash`, `encryptedPassword`, `activeSessionId`, `activeSessionAt`, **but leaks `adminEncryptedPassword`** in registration response. | `Quiz/server.js:3214-3222, 3540-3550, 5178-5210` | Add `delete copy.adminEncryptedPassword;` to `sanitizeParticipantForClient()` and avoid storing reversible student passwords on disk/Neon long-term (use admin one-time reset instead). |
| **BUG-06** | **High** | Hardcoded Fallback Secrets & Student Master Password | Run server without `JWT_SECRET`, `ADMIN_PASSWORD`, or `PROCTOR_PASSKEY` env vars; test student login with `"Student@123"`. | **Expected:** Fail fast in production or require random secret; no hardcoded universal password backdoor.<br>**Actual:** Falls back to `'bob_super_secure_jwt_secret_2026'`, `'cuivhr1234'`, `'PROCTOR-PASSKEY-2026'`, and `authenticateStudentAccount` accepts `password === 'Student@123'` for any student with a `passwordHash`. | `Quiz/server.js:72, 2885, 3870, 11533` | Remove `password === 'Student@123'` backdoor; fail startup in production if `JWT_SECRET` / `ADMIN_PASSWORD` are unset. |
| **BUG-07** | **High** | Unauthenticated Dead / Orphan Endpoints | Request `POST /api/buzzer/press`, `GET /api/teams/all`, `GET /api/retake/check/:sid/1`, or `/api/ai-practice/next` with `x-student-id` header and no JWT. | **Expected:** `401/403` without authentication or disabled when unused.<br>**Actual:** All return `HTTP 200` unauthenticated; `/api/ai-practice/*` trusts client header `x-student-id`. | `Quiz/server.js:8099-8210, 8773, 9615, 10444` | Add `requireParticipant`/`requireAdmin` or remove unused legacy routes completely. |
| **BUG-08** | **High** | Student Portal Pre-Exam Lockdown Modal Clipped | Open Student Portal at `1280×800` with sidebar expanded and click **Start Quiz**. | **Expected:** Full-screen centered rules modal overlays sidebar cleanly.<br>**Actual:** Left side of "Read Before You Start" modal and checkbox are overlapped/clipped by the sidebar because `z-70` is invalid in Tailwind CSS v3 (`z-index` becomes `auto`). | `Quiz/src/components/StudentPortal.jsx:5255` | Change `z-70` to `z-[70]` (and wrap portal modals cleanly outside the scrolling main pane). |
| **BUG-09** | **Medium** | Missing Server Validation (`rulesAccepted` & `email`) | Submit `POST /api/auth/register-individual` with `rulesAccepted: false` and `email: "not-an-email"`. | **Expected:** `400 Bad Request`.<br>**Actual:** Succeeds with `HTTP 200`, forces `rulesAccepted: true`, and stores malformed email `"not-an-email"`. | `Quiz/server.js:3421-3454` | Enforce `if (!rulesAccepted)` -> `400` and validate `email` with the same regex used in `/api/auth/register-student` (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`). |
| **BUG-10** | **Medium** | Hash Navigation Opens Wrong Login Modal Context | While on `/#register`, navigate to `/#admin`; or immediately after Admin logout, navigate to `/#student`. | **Expected:** `#admin` opens Admin Sign In; `#student` opens Student Sign In.<br>**Actual:** `handleHashChange` sets `setIsLoginOpen(true)` without updating `loginContext`. | `Quiz/src/App.jsx:151-161` | Call `setLoginContext('admin')` on `#admin` and `setLoginContext('student')` on `#student` inside `handleHashChange`. |
| **BUG-11** | **Medium** | Quiz History Counts Skipped Answers as Wrong | Finish an attempt with skipped questions (`selectedOptionIndex: null`) and view `GET /api/admin/quiz-history`. | **Expected:** Skipped answers excluded from `wrongCount`.<br>**Actual:** `ans.selectedOptionIndex !== undefined` evaluates `true` for `null`, inflating `wrongCount`. | `Quiz/server.js:1037` | Change condition to `!ans.isCorrect && !ans.isSkipped && ans.selectedOptionIndex !== null && ans.selectedOptionIndex !== undefined`. |
| **BUG-12** | **Medium** | Broken Legacy Supabase SDK Calls in Postgres Mode | Trigger fallback lookup in `handleUpdateRegistrationStatus` or `findParticipantForAdmin` when participant isn't cached. | **Expected:** Query `bob_participants` via `getParticipantFromSupabase()`.<br>**Actual:** Calls `supaClient.from('participants')...`, which throws against `pg.Pool` and fails silently in `catch {}`. | `Quiz/server.js:4739-4773, 5051-5082` | Replace `.from('participants')` calls with `getParticipantFromSupabase(...)`. |
| **BUG-13** | **Medium** | O(N) Synchronous `bcrypt` Blocking in Key Login & Registration | Measure `/api/auth/login-with-key` at 60 students and 54 concurrent logins. | **Expected:** Sub-100ms lookup, non-blocking event loop.<br>**Actual:** Single key login averages **1.37s** at 60 students (scans all 60 `resetKeyHash` sequentially with `bcrypt.compareSync`), extrapolating to **~11.4s** at 500 and **~114s** at 5,000 students. 54 concurrent logins spiked to **36.6s p95**. | `Quiz/server.js:3495, 4202-4215` | Index a fast HMAC-SHA256 lookup token (`hmac(resetKey, JWT_SECRET)`) per student for O(1) candidate lookup (followed by async `bcrypt.compare` on at most 1–2 matched rows), and switch password checks from `bcrypt.compareSync` to async `bcrypt.compare`. |
| **BUG-14** | **Low** | Credentials Tab Capacity Label Hardcoded to 50 | Raise capacity from 50 -> 60 in Candidates and open **Participants Credentials**. | **Expected:** Show `{rows.length} / 60 Enrolled`.<br>**Actual:** Shows `{rows.length} / 50 Enrolled`. | `Quiz/src/components/admin/ParticipantsCredentialsManager.jsx:185` | Pass or read `registrationCapacity.maxParticipants` instead of hardcoded `/ 50`. |
| **BUG-15** | **Low** | Theme Contrast, Dark Mode White Cards, Header Clipping & Double `<select>` Arrows | Toggle Dark/Light on Public Hero (`390×844` & `1280×800`), inspect Admin/Student portals at `1280×800`, and view Quiz Arena / Scorecard in Dark Mode. | 1) Light-mode `"OF BRAINS"` dark text against top bar.<br>2) Student `StudentQuizList` (`bg-slate-50`) and Scorecard cards (`bg-sky-50`) render bright white in Dark Mode.<br>3) Top header `"BATTLE OF BRAINS"` wraps & Logout button clips slightly at `1280×800`.<br>4) Double dropdown chevrons visible on `<select>` controls.<br>5) Minor horizontal overflow (`858.4px`) measured on body at `390×844` Light mode. | `Quiz/src/index.css:17-30`, `Navbar.jsx:87-90`, `StudentQuizList.jsx:246`, `StudentPortal.jsx:4608-4640` | Add `dark:` surface classes to `StudentQuizList.jsx` and Scorecard cards; use `@layer base` + `!important` on `appearance: none` + `background` shorthand check; fix flex shrinking / `whitespace-nowrap` on portal headers and trace wide element overflowing at `390px`. |
| **BUG-16** | **Low** | Registration Auto-Approval Enabled by Default | Fresh DB where `details.autoApproveRegistrations` is undefined. | `isAutoApproveEnabled(db)` returns `db?.details?.autoApproveRegistrations !== false` (`true` by default), immediately approving new students as `"Approved"` unless admin explicitly turns it off. | `Quiz/server.js:2718` | Decide policy explicitly; if manual approval is expected by default, change default check to `Boolean(db?.details?.autoApproveRegistrations)`. |

---

## 3. 7-Digit Key Login Review

### How It Works Currently
- **Frontend UI Replacement Confirmed:**
  - `Registration.jsx` replaced the old **Forgot / Reset Password** tab with **Login with 7-Digit Key** (`mainMode === 'keyLogin'`) and added a second **Already Registered? Quick Login with 7-Digit Key** card at the bottom of the Individual registration tab (`#register`).
  - `StudentPortal.jsx` replaced `Forgot Password?` on the Student Sign In view with **Login with 7-Digit Key** (`authMode === 'keyLogin'`).
  - `UnifiedLoginModal.jsx` offers **Login with 7-Digit Key** toggle in Student Sign In mode (hidden in Admin Sign In mode) and removed dead Forgot Password handlers.
- **API & Session Flow:**
  - `apiLoginWithKey(resetKey)` sends `POST /api/auth/login-with-key` (`{ resetKey }`).
  - Server validates `/^\d{7}$/`, scans `db.participants` (falling back to Neon `loadParticipantsFromSupabase()` if empty) with `bcrypt.compareSync(cleanKey, p.resetKeyHash)`, calls `finalizeStudentLogin()`, generates a new 16-byte `activeSessionId` (`sid` in JWT), logs the student into `#student`, and invalidates any previous browser/device session (`HTTP 401 sessionInvalidated: true` on old device's 6s heartbeat or API calls).
  - Status behavior verified: `Approved`, `Pending`, and `Correction_Requested` students can log into their Student Dashboard with their key (and `Pending` / `Correction_Requested` remain `403`-blocked from `/api/quiz/start`). `Rejected` students are removed from `db.participants`, so fresh key login fails (`401`), while an already-open `#student` session still receives `Rejected` status from `/api/auth/me` so the Rejection Popup (`Register Again` -> `/`) triggers as intended.
- **Residual Dead Forgot-Password Backend Routes:** Although the UI was cleanly removed, `POST /api/auth/reset-password` and `POST /api/auth/recover-with-key` are still registered and reachable on the backend (`server.js:4232, 4260`).

### Weaknesses & Recommended Hardening
1. **Brute-forceable 7-digit space + no rate limiting:** Only `10,000,000` numeric combinations exist, and entering *only* a key identifies and logs into whichever student owns that key without needing Student ID or Email.
2. **O(N) blocking event-loop scan (`bcrypt.compareSync`):** Scanning every registered student synchronously slows logins linearly (`1.37s` at 60 students -> `~11.4s` at 500 -> `~114s` at 5,000) and causes an easy denial-of-service vector.
3. **Timing side-channel & account enumeration:** Right keys average `1350ms` vs wrong keys `1336ms` (or early exit if `find` is used instead of `filter`).
4. **Hardening plan:**
   - Immediately add per-IP + global throttling (`429`) on `/api/auth/login-with-key` (e.g. max 5 failures per 15 min per IP).
   - Store `resetKeyDigest = crypto.createHmac('sha256', JWT_SECRET).update(cleanKey).digest('hex')` on each participant for **O(1) instant indexed lookup** during both registration uniqueness checks and `login-with-key`, keeping `bcrypt.compare` only to confirm the single matched user.
   - Optionally require Student ID alongside the 7-digit key (or upgrade to 10–12 character alphanumeric backup codes), and delete `/api/auth/reset-password` and `/api/auth/recover-with-key`.

---

## 4. Performance Numbers & Bottlenecks

Measured locally on Node `v22.22.2` (`server.js` single process, RSS memory **72.8 MB** at end of run):

| Operation / Benchmark | Concurrency | p50 Latency | p95 Latency | Notes / Bottleneck |
| --- | ---: | ---: | ---: | --- |
| Key Login (`login-with-key`, right key, 60 students) | 1 | **1,350.48 ms** | — | Loops through all 60 students with `bcrypt.compareSync` (cost 8). |
| Key Login (`login-with-key`, wrong key, 60 students) | 1 | **1,336.22 ms** | — | Average across 10 probes: **1,368.03 ms**. |
| Key Login Extrapolated @ 500 students | 1 | **~11,400 ms** | — | Linear O(N) scaling (`1368 * 500 / 60`). |
| Key Login Extrapolated @ 5,000 students | 1 | **~114,003 ms** | — | Exceeds Render request timeouts; freezes Node event loop. |
| Concurrent Logins (27 Password + 27 Key) | 54 | **18,452 ms** (Pass) / **19,746 ms** (Key) | **35,306 ms** (Pass) / **36,619 ms** (Key) | Sync `bcrypt.compareSync` serializes all 54 requests on one thread! Switching to async `bcrypt.compare` + HMAC key index drops this below ~1–2s. |
| Concurrent Quiz Starts (`/api/quiz/start`) | 54 | **478.90 ms** | **1,001.18 ms** | Error rate: 0% (`54/54` succeeded). |
| Concurrent Answer Submit (`/api/quiz/submit-answer`) | 20 | **152.69 ms** | **280.92 ms** | Mutex lock `withDBLock` remains fast when disk-backed without Postgres latency; with Neon Postgres, `withDBLock` serializes network DB roundtrips. |
| Concurrent Quiz Finish (`/api/quiz/finish`) | 52 | **394.79 ms** | **734.54 ms** | Clean mathematical reconciliation (`0` lost updates across 52 concurrent submissions). |
| Polling Payload Sizes & Bandwidth | — | `/api/competition`: **6.2 KB**<br>`/api/participants`: **8.9 KB**<br>`/api/student/quizzes`: **1.2 KB** | — | `App.jsx` polls `/api/competition` + `/api/participants` every **15s** (~60 KB/min per tab); `StudentPortal` polls `student-heartbeat` every **6s** and `StudentQuizList` polls every **10s**. At 60–500 students, ~10–80 req/s steady background polling hits `/api/competition`, `/api/auth/student-heartbeat`, and `/api/student/quizzes`. |

---

## 5. Security Findings Ranked by Risk

1. **[CRITICAL] Unauthenticated Student Account Takeover via `/api/auth/reset-password`** (`server.js:4232`) — allows resetting any student's password knowing only Roll No + Email (`HTTP 200`).
2. **[CRITICAL] Unauthenticated Vault Decryption via `/api/documents/:id/decrypt`** (`server.js:11743`) — no JWT middleware, trusts client `userRole`, and falls back to hardcoded `'PROCTOR-PASSKEY-2026'` (`HTTP 200` observed).
3. **[HIGH] Server-Side Quiz Timing Bypass on `/api/quiz/finish` & `/api/quiz/skip-question`** (`server.js:7820, 7878`) — neither verifies `expiresAt` or quiz `ENDED` before accepting batch/skip answers.
4. **[HIGH] No Rate Limiting / Lockout on Login & 7-Digit Key Login** (`server.js:2928, 3928, 4192`) — enables automated 7-digit key guessing and password stuffing plus bcrypt CPU exhaustion.
5. **[HIGH] Secret Leakage in Registration & Credentials Endpoints** (`server.js:3214, 5178`) — `adminEncryptedPassword` leaks in `POST /api/auth/register-individual` JSON output; `/api/admin/participants-credentials` returns decrypted plaintext passwords.
6. **[HIGH] Hardcoded Fallback Credentials & Master Password** (`server.js:72, 2885, 3870, 11533`) — fallback `JWT_SECRET`, `cuivhr1234`, `PROCTOR-PASSKEY-2026`, and `'Student@123'` login bypass.
7. **[HIGH] Unauthenticated Dead-Module Routes** (`server.js:8099, 8773, 9615, 10444`) — `/api/buzzer/press`, `/api/teams/all`, `/api/retake/check/*` (`200` unauthenticated) and `/api/ai-practice/*` (trusts `x-student-id` header).
8. **[MEDIUM] Missing Input Validation on `/api/auth/register-individual`** (`server.js:3421`) — `rulesAccepted=false` ignored (`HTTP 200`) and invalid email strings accepted; no Helmet/CSP headers (`Content-Security-Policy: absent`, `Access-Control-Allow-Origin: *`).
9. **[PASSED] Positive Security Controls Verified:**
   - Single-session enforcement (`sid` tracking) immediately invalidated prior Admin & Student tokens with `401 sessionInvalidated: true` (including after server restart).
   - IDOR prevented on `/api/quiz/attempt-status/:id` and `/api/quiz/submit-answer` (`404`).
   - RBAC blocked student JWTs on tested `/api/admin/*` and `/api/results/publish` routes (`403`).
   - Quiz start payloads sanitize `correct`, `correctOption`, and `explanation`.
   - Public `/api/participants` hides `passwordHash`, `resetKeyHash`, `encryptedPassword`, `activeSessionId`, `mobile`, and `email`.

---

## 6. Dead Code and Cleanup List

### Unrendered / Dead Frontend Components (`Quiz/src/components/`)
- `PracticeArena.jsx` — never imported anywhere.
- `BuzzerConsole.jsx` — never imported anywhere.
- `RapidFireConsole.jsx` — never imported anywhere.
- `EncryptedVaultManager.jsx` — never imported anywhere.
- `RegisteredParticipants.jsx`, `Rounds.jsx`, `Rules.jsx` — legacy landing/section components not imported in `App.jsx` or `AdminPanel.jsx`.
- `AdminPanel.jsx` imports & conditional branches unreachable from `navTabs`: `TeamsManager.jsx`, `ResultsManagement.jsx`, `RetakePermissionsManager.jsx`, `RetakeRequestsPanel.jsx`, `AnnouncementsManager.jsx`, `AuditLogsViewer.jsx`, `SubAdminManager.jsx` (`SINGLE_ADMIN_MODE = true` disables sub-admins).

### Unused / Legacy Backend Files & Endpoints
- `Quiz/models/supabaseSync.js` — superseded by `Quiz/models/postgresSync.js`.
- `POST /api/auth/reset-password` & `POST /api/auth/recover-with-key` (`server.js:4232, 4260`) — superseded by `/api/auth/login-with-key`.
- Unreachable/orphan route groups in `server.js`: `/api/buzzer/*`, `/api/rapidfire/*`, `/api/documents/*`, `/api/ai-practice/*`, `/api/teams/*`, `/api/partners/*`, `/api/audit-logs`, `/api/announcements/*`, `/api/admin/subadmins/*`, and dead `.from('participants')` calls (`server.js:4739, 5051`).

---

## 7. UX Problems

1. **Blocked/Clipped Pre-Start Modal:** At `1280×800`, clicking Start Quiz displays "Read Before You Start" behind the left sidebar due to invalid `z-70` (`StudentPortal.jsx:5255`).
2. **Dark Mode Contrast Broken on Student Quiz List & Scorecard:** `StudentQuizList.jsx:246` (`bg-slate-50`) and `StudentPortal.jsx:4608` (`bg-sky-50`) stay bright white even when the Student Portal is in Dark Mode.
3. **Header Wrapping & Logout Clipping (`1280×800`):** Brand title `"BATTLE OF BRAINS"` wraps onto 2 lines and pushes the rightmost Logout button slightly off-edge in Admin & Student headers.
4. **Light Mode Navbar/Hero Text Contrast & Mobile Width (`390×844`):** `"OF BRAINS"` renders low-contrast dark text near the dark hero edge in Light Mode, and body scroll/box width measured `858.4px` in Light Mode mobile check.
5. **Double `<select>` Dropdown Chevrons:** Registration, Subjects, and Quizzes `<select>` inputs show both native and custom arrows in headless Chromium despite `index.css:17`.
6. **Wrong Login Modal on Hash Change:** Switching hash `/#admin` from `/#register` or `/#student` after Admin logout keeps the previous `loginContext` (`App.jsx:151-161`).
7. **Credentials Cap Text Stale:** Shows `/ 50 Enrolled` regardless of updated registration capacity (`ParticipantsCredentialsManager.jsx:185`).
8. **Bottom Quick-Key Login Visibility:** At `#register`, the bottom Quick Key card disappears when switching to the top "Login with 7-Digit Key" tab (only visible under "Register Individually", which works cleanly but is good to note).

---

## 8. Improvements to Make in the Project

### Do First (Critical Security & Integrity Fixes)
1. **Delete legacy Forgot Password endpoints** — Remove `app.post('/api/auth/reset-password', ...)` and `app.post('/api/auth/recover-with-key', ...)` in `Quiz/server.js:4232-4346`.
2. **Lock down or remove Document Vault & orphan routes** — In `Quiz/server.js:11743`, add `requirePermission('manage_documents')` to `/api/documents/:id/decrypt` (or remove `/api/documents/*`, `/api/buzzer/*`, `/api/rapidfire/*`, `/api/ai-practice/*` if unused), remove `PROCTOR-PASSKEY-2026` fallback, and add `requireParticipant`/`requireAdmin` to `/api/teams/all` and `/api/retake/check/:studentId/:roundNumber`.
3. **Enforce quiz timer & status in `/api/quiz/finish` and `/api/quiz/skip-question`** — In `Quiz/server.js:7820-7950`, reject answers/skips if `attempt.status !== 'in_progress'`, `Date.now() > new Date(attempt.expiresAt).getTime()`, or `getQuizState(attemptQuiz) === 'ENDED'`.
4. **Strip `adminEncryptedPassword` from client payloads** — Add `delete copy.adminEncryptedPassword;` inside `sanitizeParticipantForClient()` (`Quiz/server.js:3214-3222`).
5. **Add rate limiting on auth & key login** — Apply `express-rate-limit` (or in-memory sliding window limiter returning `429`) to `/api/auth/login`, `/api/auth/unified-login`, `/api/auth/student-login`, `/api/auth/login-with-key`, and `/api/auth/register-individual`.
6. **Fix O(N) synchronous bcrypt bottleneck on Key Login & Registration** — Store an indexed HMAC digest `resetKeyDigest = crypto.createHmac('sha256', JWT_SECRET).update(cleanKey).digest('hex')` for O(1) participant lookup in `login-with-key` and `register-individual`, and switch `bcrypt.compareSync` to async `bcrypt.compare()` in `authenticateStudentAccount` so 54+ concurrent logins never stall the event loop (`36.6s` -> `<1.5s`).

### Do Next (High/Medium Functional & UI Fixes)
7. **Fix `Read Before You Start` modal z-index** — Change `z-70` to `z-[70]` in `Quiz/src/components/StudentPortal.jsx:5255`.
8. **Fix backend validation on `/api/auth/register-individual`** — Require `rulesAccepted === true` and validate `email` format regex in `Quiz/server.js:3421-3454`.
9. **Fix `handleHashChange` login context** — Set `setLoginContext('admin')` for `#admin` and `setLoginContext('student')` for `#student` in `Quiz/src/App.jsx:151-161`.
10. **Fix skipped answers counted as wrong in Quiz History** — Update `wrongCount` filter in `Quiz/server.js:1037` to exclude `ans.isSkipped` and `ans.selectedOptionIndex === null`.
11. **Remove hardcoded secrets & `'Student@123'` bypass** — Require `JWT_SECRET` & `ADMIN_PASSWORD` in production and remove `password === 'Student@123'` in `Quiz/server.js:72, 2885, 3870`.
12. **Fix legacy `supaClient.from('participants')` calls** — Replace `Quiz/server.js:4739-4773` and `5051-5082` with `getParticipantFromSupabase(...)`.
13. **Fix Dark Mode Student cards & Light Mode Navbar/Header sizing** — Add `dark:` variants to `StudentQuizList.jsx:246` and `StudentPortal.jsx:4608-4640`, prevent `whitespace-nowrap` wrapping/Logout clipping at `1280px`, and inspect `Navbar.jsx:88` light-theme text/background rule.

### Nice to Have (Cleanup, Hardening & Polish)
14. **Remove dead code** — Delete unused frontend modules (`PracticeArena.jsx`, `BuzzerConsole.jsx`, `RapidFireConsole.jsx`, `EncryptedVaultManager.jsx`, `RegisteredParticipants.jsx`, `Rounds.jsx`, `Rules.jsx`, `SubAdminManager.jsx`, `supabaseSync.js`) to slim bundle size and eliminate dormant attack surface.
15. **Dynamic Enrolled Cap & Double Select Chevron Cleanup** — Replace `/ 50` in `ParticipantsCredentialsManager.jsx:185` with `registrationCapacity.maxParticipants`, and refine CSS specificity (`appearance: none !important` + `::-ms-expand`) in `Quiz/src/index.css:17-30`.
16. **Security Headers & CORS Restriction** — Add `helmet` CSP/X-Frame-Options/HSTS headers and restrict `cors({ origin })` to the configured app origin(s) in `Quiz/server.js:74`.
17. **Reduce Idle Polling Overhead** — Consolidate overlapping 6s/10s/15s polling loops (or use SSE / WebSockets for quiz start and session invalidation notices) to cut request load at 500+ concurrent users.
