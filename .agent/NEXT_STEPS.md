# NEXT_STEPS
1. Review and (on approval) commit Chunk 4: production `TOKEN_SECRET` validation (`src/config.js`, tests, `.env.example`, README, docs; uncommitted; 34 unit + 13 contract tests passing).
2. Add auth rate limiting (audit S2: `/api/auth/login`, `/api/auth/signup`).
3. Implement **G2**: AI innings summary with 3 highlights when an innings ends (hook `innings_end` in `MatchService`, new `summarizeInnings` in `src/ai/*`, broadcast `{ type: 'innings_summary' }`, render in client).
4. Add **G1** Redis adapter behind an env flag.
5. Add admin match-creation endpoint and multiple simultaneous matches.
