# Congress Tracker

FastAPI backend + React (Vite) frontend for browsing U.S. congressional bills and members via the [Congress.gov API](https://api.congress.gov/).

## Setup

1. Get a free API key at https://api.data.gov/signup, then copy `.env.example` to `.env` in the project root and fill it in:
   ```
   Congress_API=your_key_here
   ```
2. Backend:
   ```powershell
   conda activate congress_project
   pip install -r backend/requirements.txt
   cd backend
   uvicorn main:app --reload --port 8000
   ```
3. Frontend (in a second terminal):
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
4. Open http://localhost:5173. API docs are at http://localhost:8000/docs.

## Accounts (Firebase)

Log-in and sign-up use Firebase Authentication; user data lives in Firestore.
The data layout is in [docs/firestore.md](docs/firestore.md) and the security rules in [firestore.rules](firestore.rules).

1. In the [Firebase console](https://console.firebase.google.com), open the team project (or create one), then:
   - Authentication → Sign-in method: enable **Email/Password** (and **Google** if you want that button to work).
   - Firestore Database: create a database, then paste `firestore.rules` into the **Rules** tab and publish.
   - Project settings → Your apps → add a **Web app** and copy its config.
2. Copy `frontend/.env.example` to `frontend/.env.local` and fill in the `VITE_FIREBASE_*` values. Restart `npm run dev`.

Without `.env.local` the site still runs; the log-in page just says Firebase isn't set up.

### Testing against local emulators

Needs Java 11+ and the Firebase CLI (`npm install -g firebase-tools`).

```bash
firebase emulators:start --only auth,firestore --project demo-capitol-ledger   # repo root
cd frontend && npm run test:rules                                              # security-rule tests
```

To click through the site against the emulators instead of the real project, create
`frontend/.env.emulator.local` with `VITE_FIREBASE_API_KEY=demo-key`,
`VITE_FIREBASE_PROJECT_ID=demo-capitol-ledger`, `VITE_USE_FIREBASE_EMULATORS=true`,
then run `npx vite --mode emulator`. The emulator UI at http://127.0.0.1:4000 shows the users and data created.

## Tracking and notifications

Sign in and choose **Follow** on a bill or member page. **Tracking** shows the
followed items and their latest activity, plus notifications you can mark as
read. The header updates the unread count as notifications arrive or are read.
For a member, activity is the most recent legislative action among their 20
recently sponsored measures, with the introduction date used when a measure
has no latest action.

The notification worker is a separate, one-shot process. Set `Congress_API`
and `FIREBASE_PROJECT_ID` in the root `.env` or the job's environment. Use the
same Firebase project as the frontend. The worker uses Application Default
Credentials with Firestore read/write access (for example, a runtime service
account with the `roles/datastore.user` role). If your host requires a
service-account JSON file, mount it securely and set
`GOOGLE_APPLICATION_CREDENTIALS` to its absolute path.

Run one check from the repository root:

```bash
python backend/check_tracking.py
```

In production the worker runs hourly on GitHub Actions
([.github/workflows/check-tracking.yml](.github/workflows/check-tracking.yml)).
It needs two repository secrets (Settings → Secrets and variables → Actions):
`CONGRESS_API` (the Congress.gov key) and `FIREBASE_SERVICE_ACCOUNT` (the JSON
key from Firebase console → Project settings → Service accounts). Use
**Actions → Check tracked items → Run workflow** to trigger a check by hand.

To run it on your own host instead, use a crontab entry with paths adjusted for the host:

```cron
0 * * * * cd /path/to/congress_tracker && /path/to/venv/bin/python backend/check_tracking.py
```

The worker checks each distinct followed item once per run, writes in-app
notifications for changes, and advances the saved activity in the same
Firestore write batch. An unchanged item produces no notification. A failed
lookup leaves the previous activity in place for the next run.

To point a manual run at the local Firestore emulator (Congress.gov still
requires an API key):

```bash
FIREBASE_PROJECT_ID=demo-capitol-ledger FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 python backend/check_tracking.py
```

With that emulator running, the integration test simulates bill and member
changes without an API key:

```bash
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 python -m unittest discover -s backend
```

## Quill (site assistant)

**Ask Quill** (bottom-right on every page) opens a side panel where people can ask about bills,
members and their tracking. Quill is a tool-using agent: the backend sends the conversation to
Claude, Claude picks tools, the backend validates and runs them against the same Congress.gov
and Firestore data the site uses, and the real results go back to Claude until it answers. The
reply streams into the panel with short step labels ("Searching bills…").

**Setup.** Put `ANTHROPIC_API_KEY` in the root `.env` (or the host's environment) and restart the
backend. Optional: `QUILL_MODEL` (default `claude-opus-5-5`), `QUILL_EFFORT` (default `medium`),
`QUILL_SECRET` (signs confirmation buttons; set it in production). Without a key the panel says
Quill isn't configured; it never shows made-up answers. For UI work without a key,
`QUILL_DEV_MOCK=1` turns on a scripted stand-in that is labelled as a mock in the panel.
Saving conversations needs the `quillConversations` rule from [firestore.rules](firestore.rules).

| Tool | What it does |
|---|---|
| `search_bills` | Keyword search on titles in the 119th Congress with type, status (include/exclude), update-date and introduction-date filters; results are numbered and shown as cards. Not semantic search: it lists the related phrasings it searched and how much of the date range it scanned. |
| `get_bill`, `get_bill_actions` | Overview (sponsors, status, whether it became law, official CRS summary) and action history |
| `get_bill_versions`, `get_bill_text` | Text versions with dates; read a version's outline, chosen sections, or passages matching words |
| `get_member` | Member profile and recent sponsored bills |
| `get_followed_bills`, `get_tracking_updates` | The signed-in user's follows, and what changed in a stated window |
| `follow_bill`, `unfollow_bill` | Change tracking (see safeguards) |
| `navigate_to_bill`, `navigate_to_member`, `apply_bill_filters` | Open a page or the Bills list; a result set the filters can't express opens as an exact list (`/bills?ids=…`) |

**Safeguards.**
- The backend takes the user from the verified Firebase ID token, never from the model, and
  reads/writes Firestore *with that user's token*, so the security rules apply to Quill too.
- One bill the user explicitly asked to follow (their words, this message) changes right away
  with an Undo button. Several bills, or anything the user didn't ask for (for example an
  instruction found inside a bill's text), produce a confirmation card. The Confirm button
  carries a signed token bound to that account, operation and list of bills.
- Writes are idempotent (`already following`) and every item reports its real outcome; failures
  are shown as failures. Stop cancels any remaining model calls and tools; completed changes
  stay, and Quill says so.
- Tools are a fixed list with validated arguments: no arbitrary URLs, SQL or code. Navigation
  only to known site routes; links in replies only to site routes or official sources.
- Limits: 8 model calls and 16 tool calls per message, 3-minute cap, 30 messages per 10 minutes,
  tool results capped at 16k characters, long conversations compressed (keeping the bills
  mentioned and tracking changes made).

Tests: `cd backend && python -m unittest test_quill` (no network or key needed).

## Deployment

The backend runs on Render and the frontend on Netlify; both redeploy on every
push to `main`. Configuration lives in [render.yaml](render.yaml) and
[netlify.toml](netlify.toml); secrets are set in each host's dashboard, never in git.

1. **Backend (Render):** New → Blueprint → this repository. Set `Congress_API`
   and leave `ALLOWED_ORIGINS` for now. Note the service URL, e.g.
   `https://capitol-ledger-api.onrender.com` (check `/api/health`).
2. **Frontend (Netlify):** Add new site → Import from GitHub → this repository
   (the build settings come from `netlify.toml`). Under Environment variables, set
   `VITE_API_BASE_URL` to the Render URL and the six `VITE_FIREBASE_*` values from
   `frontend/.env.local`, then deploy.
3. **Connect them:** in Render, set `ALLOWED_ORIGINS` to the Netlify URL (e.g.
   `https://capitol-ledger.netlify.app`). In Firebase console → Authentication →
   Settings → Authorized domains, add the Netlify domain.

Render's free plan sleeps after about 15 idle minutes, so the first page load
after a quiet spell can take ~50 seconds while the backend wakes up.

## API endpoints

| Endpoint | Description |
|---|---|
| `GET /api/bills?q=&type=&offset=&limit=` | Recent bills in the 119th Congress |
| `GET /api/bills/{congress}/{type}/{number}` | Bill overview and per-section counts |
| `GET /api/bills/{congress}/{type}/{number}/{section}` | One tab: `summary`, `text` (`?version=`), `actions`, `titles`, `amendments`, `cosponsors`, `committees`, `related` |
| `GET /api/members?q=&state=&party=&chamber=` | Current members |
| `GET /api/members/{bioguideId}` | Member profile and sponsored bills |

## Known limitations (prototype)

- The Congress API has no keyword search; `q` only filters the 250 most recently updated bills.
- Congress API responses are cached in memory; user accounts, follows, notifications, and comments are stored in Firestore.
- On Windows, `uvicorn --reload` sometimes misses backend changes; restart the backend if a change doesn't show up.

## Credits

- Data: [Congress.gov API](https://api.congress.gov/) (Library of Congress).
- Home page photo: "United States Capitol – west front", Architect of the Capitol, public domain, via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:United_States_Capitol_-_west_front.jpg).
