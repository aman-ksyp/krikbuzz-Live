# TESTING

## Commands
```bash
npm install          # one-time
npm test             # unit + contract (real HTTP + WS)
npm run test:unit    # pure unit tests only
npm run seed         # create or update the admin account + demo match
```

## Admin seed
`src/seed.js` holds `resolveAdminCredentials`, `seedAdmin` (create or update, existing scrypt hashing, role `admin`) and `ensureAdminSeed` (first-boot create-only). `scripts/seed.js` / `npm run seed` uses them; `createServer()` calls `ensureAdminSeed(store, serverConfig)`.

## Production secrets
`src/config.js` exports `resolveTokenSecret({ secret, env })`. Outside production, `TOKEN_SECRET` falls back to the dev default; with `NODE_ENV=production`, importing `src/config.js` throws unless `TOKEN_SECRET` is explicit, not the dev default and at least 32 characters. Unit tests spawn a clean-env child process so the current shell environment is never mutated.

## What is covered

### Unit (`tests/unit.test.js`)
- Scoring: legal balls, wides/no-balls (runs + extras, ball not counted), wickets.
- Overs/balls arithmetic: `overs` display, run rate, legal-ball filtering.
- Over total from ball list, bucket scoring (10 / 3 / 0).
- Password hash/verify, token sign/verify/expiry.
- Production `TOKEN_SECRET` validation (`resolveTokenSecret` + clean-env config load probes): missing, dev-default and weak secrets fail; strong secret and development fallback pass.
- Moderation: abusive text blocked, clean text allowed.
- Grounding validator: numbers not in facts rejected.

### Contract (`tests/contract.test.js`)
Starts the server on an ephemeral port with a temp DB, then:
- `GET /api/health` → `{ status: "ok" }`.
- Signup → token → login → `me`; role escalation rejected.
- `GET /api/matches` includes `demo`.
- `POST /api/matches/demo/simulate` forbidden for fan, allowed for admin; appends ball with increasing `seq`.
- Admin seed (unit suite): create admin with hashed password + role, promote existing fan and rotate password, env/default/production credential rules, first-boot auto-seed create-only, admin login + simulate through the real server.
- `GET /api/matches/demo/balls?since=<seq>` returns only balls after `seq`, ascending.
- WebSocket `/ws?matchId=demo&since=0`: receives replay then live `type: "ball"` with increasing `seq` within 1 s.
- Predictions: lock (423) after over starts, duplicate (409), scoring updates leaderboard.
- Chat: persists, rate limits (429), blocks abuse (422).
- Ask: returns grounded answer; refuses unknown.

## Manual smoke
```bash
npm start
curl http://localhost:3000/api/health
# open http://localhost:3000
```
