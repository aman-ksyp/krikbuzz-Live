# KNOWN_ISSUES

| # | Issue | Impact | Mitigation / next step |
|---|---|---|---|
| 0 | Fixed in Chunk 3: admin was not available on a fresh DB; `npm run seed` (`scripts/seed.js`) creates or updates the admin, and `createServer()` auto-seeds a missing admin on first boot | Was: admin-only simulate returned 401 | `ADMIN_PASSWORD` required in production; dev default documented in README |
| 1 | Single-process WS hub; no Redis fan-out | Cannot run multiple instances yet (G1 pending) | Add Redis adapter in `src/realtime.js` behind `REDIS_URL` |
| 2 | SQLite single-writer | Write contention under heavy load | Move to Postgres adapter in `src/store.js` |
| 3 | Only `demo` match exists by default | Cannot browse multiple live matches | Add match creation endpoint (admin); tests create their own matches via store |
| 4 | No token revocation | Logout is client-side only | Accept for scope; add session table if needed |
| 5 | Innings lifecycle fixed (10 wickets, over limit, chase target); AI innings summary still pending | G2 pending | Simulator restart verified by regression tests |
| 6 | `node:sqlite` emits ExperimentalWarning on some Node versions | Cosmetic | Harmless; suppress in start script if noisy |
| 7 | Prediction target is the upcoming over; if the simulator cadence is very fast a fan still has roughly one over of real time | Low - window open for the whole preceding over (~99% of samples at default cadence) | Revisit if a pause window is added |
| 8 | No rate limiting on `/api/auth/login` and `/api/auth/signup` (audit S2) | Medium - brute-force / account enumeration | Add per-IP+email throttling before production exposure |
