# NEXT_STEPS

1. Implement **P0 #2**: prediction window availability — simulator currently bowls continuously so the next over is only open ~27% of the time; decouple so fans can predict.
2. Implement **G2**: AI innings summary with 3 highlights when an innings ends (hook `innings_end` in `MatchService`, new `summarizeInnings` in `src/ai/*`, broadcast `{ type: 'innings_summary' }`, render in client).
3. Add **G1** Redis adapter behind an env flag.
4. Add admin match-creation endpoint and multiple simultaneous matches.
