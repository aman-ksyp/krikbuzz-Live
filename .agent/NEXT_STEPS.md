# NEXT_STEPS

1. Implement **G2**: AI innings summary with 3 highlights when an innings ends (hook `over_end` in `MatchService`, new `summarizeInnings` in `src/ai/*`, broadcast `{ type: 'innings_summary' }`, render in client).
2. Implement **G1**: Redis pub/sub adapter in `src/realtime.js` behind `REDIS_URL` so multiple instances share fan-out.
3. Bonus: PWA offline scorecard, wicket push notifications, voice Ask the Match.
4. Add admin match creation endpoint and a second live match for manual testing.
5. Optional: suppress `node:sqlite` ExperimentalWarning in start script.
