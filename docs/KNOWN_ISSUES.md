# KNOWN_ISSUES

| # | Issue | Impact | Mitigation / next step |
|---|---|---|---|
| 1 | Single-process WS hub; no Redis fan-out | Cannot run multiple instances yet (G1 pending) | Add Redis adapter in `src/realtime.js` behind `REDIS_URL` |
| 2 | SQLite single-writer | Write contention under heavy load | Move to Postgres adapter in `src/store.js` |
| 3 | Only `demo` match exists by default | Cannot browse multiple live matches | Add match creation endpoint (admin); tests create their own matches via store |
| 4 | No token revocation | Logout is client-side only | Accept for scope; add session table if needed |
| 5 | Innings end only flips to second innings; no innings summary yet | G2 pending | Implement summary on over close event |
| 6 | `node:sqlite` emits ExperimentalWarning on some Node versions | Cosmetic | Harmless; suppress in start script if noisy |
