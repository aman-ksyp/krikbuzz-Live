# KNOWN_ISSUES

**Production configuration:** Admin creation requires `ADMIN_PASSWORD`. Without it, the server starts but intentionally skips automatic admin creation. See [admin setup](../README.md#admin-account).

| # | Issue | Impact | Mitigation / next step |
|---|---|---|---|
| 1 | Single-process WS hub; no Redis fan-out | Cannot run multiple instances yet (G1 pending) | Add Redis adapter in `src/realtime.js` behind `REDIS_URL` |
| 2 | SQLite single-writer | Write contention under heavy load | Move to Postgres adapter in `src/store.js` |
| 3 | Only `demo` match exists by default | Cannot browse multiple live matches | Add match creation endpoint (admin); tests create their own matches via store |
| 4 | No token revocation | Logout is client-side only | Accept for scope; add session table if needed |
| 5 | Optional G2 innings summaries implemented, live only | Disconnected fans can miss the three highlights | Summary events are not in ball replay |
| 6 | `node:sqlite` emits ExperimentalWarning on some Node versions | Cosmetic | Harmless; suppress in start script if noisy |
| 7 | Prediction target is the upcoming over; if the simulator cadence is very fast a fan still has roughly one over of real time | Low - window open for the whole preceding over (~99% of samples at default cadence) | Revisit if a pause window is added |
| 8 | Per-IP login (10/min) and signup (5/min) limits are in memory | Counters reset on restart and are not shared across instances | Use shared counters if scaling out |
| 9 | Chat reconnect loads the latest 50 messages | Longer disconnects may leave older messages outside the visible window | HTTP history supports up to 200 messages |
| 10 | Demo cycles discard prior balls and predictions | Replay is for the retained cycle, not an archive | Follow `match_reset` and continue from the boundary |
