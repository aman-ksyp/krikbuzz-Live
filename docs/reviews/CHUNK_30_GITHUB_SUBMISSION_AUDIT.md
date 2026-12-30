# Chunk 30 — GitHub submission repository audit

2026-12-27 · `aman-ksyp/krikbuzz-Live` · local `main` at `ee71d54`

**Verdict: keep the tracked implementation and evidence.** No tracked file was confirmed disposable. The main submission risks are stale reviewer-facing status, accidentally including local artifacts, and ambiguity about the seed command. The two review patches are not equivalent to one another or exact copies of HEAD.

## Scope and evidence

Read-only inspection except creation of this requested report. Paths below are relative to the repository root. Before this report, 50 files were tracked, seven were untracked and not ignored, and no tracked files differed from HEAD or were staged. The local `origin/main` tracking reference matched HEAD; no fetch or live GitHub check was performed. An untracked file is not part of a clone of this commit. Do not assume a ZIP of the working directory has the same contents.

Evidence: Git status including individual untracked paths, tracked/ignored inventories, ignore-rule checks, local path history, manifest and lockfile comparison, documentation references, test declarations and targeted source/configuration inspection. No server, seed, tests, dependency installation or deployment ran. The earlier Chunk 29 run reported 81 unit and 26 contract passes; this audit independently counted declarations, not execution results.

## Current structure and keep list — confirmed, tracked

| Directory | Exact filenames within directory | Submission purpose |
|---|---|---|
| Root | `README.md`, `.env.example`, `.gitignore`, `package.json`, `package-lock.json` | Setup, safe configuration template, exclusions, runtime and reproducible dependencies. Keep all. |
| Root | `AGENTS.md` | Contributor workflow. Not required at runtime; retain while the project uses it. |
| `src/` | `app.js`, `auth.js`, `config.js`, `db.js`, `rateLimit.js`, `realtime.js`, `scoring.js`, `seed.js`, `server.js`, `store.js` | Application, auth, storage, delivery, scoring and startup. |
| `src/ai/` | `facts.js`, `index.js`, `mock.js`, `openai.js` | Grounding, provider selection, deterministic fallback and external adapter. |
| `src/routes/` | `auth.js`, `matches.js` | HTTP contract and authorization. |
| `src/services/` | `matchService.js`, `simulator.js` | Match lifecycle, predictions and always-live demo. |
| `public/` | `index.html`, `app.js`, `styles.css` | Complete browser client; no frontend build output needed. |
| `scripts/` | `seed.js` | CLI entry point. Not a duplicate of `src/seed.js`, which contains reusable seeding logic. |
| `tests/` | `unit.test.js`, `contract.test.js`, `helpers.js` | Local regression, persistence, HTTP/WS and isolated-server evidence. Keep all three. |
| `docs/` | `PROJECT_CONTEXT.md`, `COMPLIANCE.md`, `TESTING.md`, `API_REFERENCE.md`, `AI_USAGE_LOG.md`, `ARCHITECTURE.md`, `DATABASE.md`, `TECH_STACK.md`, `KNOWN_ISSUES.md` | Assignment scope, evidence, contracts, trade-offs and limitations. |
| `docs/` | `CHANGELOG.md`, `CODING_STANDARDS.md`, `DECISIONS.md`, `TASKS.md` | Engineering history and decision rationale. Keep; distinguish historical from current claims. |
| `.agent/` | `BLOCKERS.md`, `CURRENT_STATE.md`, `FILE_INDEX.md`, `LAST_SESSION.md`, `MODULE_STATUS.md`, `NEXT_STEPS.md` | Internal handoff files referenced by `AGENTS.md` and README. Keep for now; refresh stale status or separate from evaluator navigation. |

`.git/` is local Git metadata. `node_modules/`, `data/` and `.env` are ignored local paths. `docs/reviews/` contained only untracked documents before this report. No byte-identical files were found among the original 57 non-ignored files. No tracked database, generated dependency tree, coverage directory, review patch or debug log was found. The generated lockfile is intentional.

## Removal and preservation recommendations — no deletions performed

| Exact path | Confirmed observation | Recommendation |
|---|---|---|
| `chunk-18b-review.patch` | Untracked, 87,724 bytes; 12 file diffs. All 12 resulting blob prefixes match versions in local history at their respective paths, only three match HEAD. | Strongest candidate for removal **from the submission folder** after owner approval. Archive outside the repo if the review grouping matters; individual historical matches do not prove the whole patch is reproducible from one commit. |
| `final-review.patch` | Untracked, 202,110 bytes. 19 of 25 resulting file versions match HEAD. Six did not match local path history: `.agent/CURRENT_STATE.md`, `.agent/LAST_SESSION.md`, `.agent/NEXT_STEPS.md`, `docs/CHANGELOG.md`, `docs/TASKS.md`, `tests/unit.test.js`. | Exclude from submission, **preserve the original**. Compare these six snapshots before considering deletion, especially the test changes. Unmatched versions do not prove missing functionality. |
| `docs/FINAL_COMPLIANCE_AUDIT.md` | Untracked historical assessment at `8994870`, including older test counts and requirement checks. | Retain as dated historical evidence; do not present as the current verdict alongside `docs/COMPLIANCE.md`. |
| `docs/PROJECT_AUDIT.md` | Untracked earlier assessment at `c7bb992`, including issues and deployment concerns. | Preserve for issue provenance. Archive separately or label by commit if intentionally published. |
| `docs/reviews/P0_FIX_1_REVIEW.md` | Untracked 1,125-line review including diffs, lifecycle and scoring rationale. | Preserve review rationale and evidence. Avoid publishing large repeated diffs unless needed for assessment. |
| `docs/reviews/P0_FIX_2_REVIEW.md` | Untracked prediction-window review with verification and risks. | Preserve for traceability. Not required for running the application. |
| `docs/source-notes.md` | Untracked short assignment overview, architecture and stack notes. | Keep as source context; not a replacement for the full brief. Check permission and need before publishing. |
| `.env`, `data/krikbuzz.db`, `data/krikbuzz.db-shm`, `data/krikbuzz.db-wal`, `node_modules/` | Present locally and ignored. | Exclude from any submission archive. **Do not delete** local settings, database or sidecars as cleanup. Dependencies are reinstallable. |

## README, documentation and reference checks

**Confirmed strengths.** `README.md` covers the challenge, features, Node minimum, install/start, admin setup, offline AI, provider parameters, simulator and both test scripts. Its Node requirement agrees with `package.json`. The client references existing `public/styles.css`, `public/app.js` and the `main` anchor. All 27 local inline Markdown path occurrences checked before report creation resolved to tracked files. All 52 distinct U and 26 distinct C test starting lines cited in `docs/COMPLIANCE.md` pointed to test declarations. This does not validate external URLs or prove every prose claim.

**Confirmed inconsistencies and omissions:**

1. `docs/COMPLIANCE.md` describes unstaged Chunks 21–28 on `20754d3`, not the present clean tracked tree at `ee71d54`. `docs/TASKS.md` and `.agent/CURRENT_STATE.md` also show 80 unit tests. `tests/unit.test.js` now declares 81, including the extra stale-message regression at line 1995; `tests/contract.test.js` declares 26. Preserve dated results, but distinguish the later run and the actual submission revision. `.agent/NEXT_STEPS.md` still asks for review of an unstaged diff. `.agent/LAST_SESSION.md` is historical, not a current verdict.
2. `.agent/MODULE_STATUS.md` still lists 34 unit / 13 contract tests, an uncommitted configuration change and G2 as pending. `docs/COMPLIANCE.md` and the G2 tests document local summary verification. Retain M3 and M6 as PARTIAL pending deployed latency and real-provider evidence; G1 Redis is not implemented. Local G2 evidence does not prove external model use.
3. `.agent/FILE_INDEX.md` omits `src/rateLimit.js` and `src/scoring.js` despite being the prescribed source lookup. It also omits `README.md`, `AGENTS.md`, `package-lock.json` and the six `.agent/` paths from its tables. `.agent/LAST_SESSION.md` mentions `docs/PROJECT_AUDIT.md` and `docs/source-notes.md` as literal paths; both exist locally but are absent from a clean clone. These are not broken Markdown hyperlinks.
4. `README.md` omits `scripts/` from the layout and says npm scripts automatically load `.env`. Only `start`, `dev`, `seed` and `simulate` specify the env-file flag; neither test script does. `DB_PATH` is supported in `src/config.js` and documented in `docs/DATABASE.md`, but absent from `.env.example` and the README table. The admin password is needed to seed in production; missing credentials skip first-boot admin creation rather than preventing an otherwise valid server from starting (`src/seed.js`).
5. `README.md` suggests opening localhost on a phone. On a separate handset localhost means the phone, not a laptop serving the app. Distinguish desktop narrow-window QA from a device using an approved reachable host. `README.md` and `docs/TESTING.md` already separate the two test commands correctly.

**Suggestions, not blockers:** Lead the README Docs section with `docs/COMPLIANCE.md`, `docs/API_REFERENCE.md`, `docs/ARCHITECTURE.md` and `docs/TESTING.md` instead of internal agent instructions. Mention that demo reset clears prior-cycle balls and predictions while retaining sequence continuity; see `docs/KNOWN_ISSUES.md`. Add a live URL only when verified. Prefer `npm ci` for clean evaluator installs using the committed lockfile.

## Project configuration, test and debug findings

- **Confirmed:** `package.json` declares Node `>=22.13.0`, Express and `ws`. Root dependency declarations match `package-lock.json`. No install or dependency-health assessment was performed. `npm run test:unit` runs `tests/unit.test.js`; `npm test` runs `tests/contract.test.js`, not both. `tests/helpers.js` uses temporary test server storage. `docs/TESTING.md` explains the long rate-window checks. Keep the tests and helpers intact.
- **Confirmed:** `npm run simulate` and `npm run seed` both invoke `scripts/seed.js`. This compatibility alias is noted in `docs/CHANGELOG.md`; it can write admin/demo data, not start live simulation. Document that distinction before considering any script removal. `npm start` drives the simulator by default.
- **Confirmed:** `public/app.js:810` exposes `window.__krikbuzz` for manual QA and VM tests. `tests/unit.test.js` relies on it. This is not a disposable debug file. No standalone debug script or `debugger` statement was identified in the checked application paths. Preserve operational logging; review the QA hook separately before public deployment rather than breaking tests during submission cleanup.

## Security and ignore coverage

- **Confirmed:** `.gitignore` covers `node_modules/`, `.env`, `data/`, `*.log`, `coverage/` and `.DS_Store`. Git confirmed `.env`, `data/` and `node_modules/` are ignored. `.env.example` is tracked with blank API key, signing secret and admin password fields. The local `.env` and database contents were not opened. Local reachable history filename checks for `.env`, `.env.*`, `*.db`, `*.sqlite`, `*.pem` and `*.key` returned only `.env.example`.
- **Limited finding:** A local pattern check of the 57 original non-ignored files, including the review material, found no matching common private-key headers, selected token formats or embedded URL credentials. No confirmed live credential exposure in this scope. This is not a complete historical content scan or a guarantee that no secrets exist. Public development defaults and test fixtures are not evidence of compromised production credentials. Use independent production values and avoid command-line passwords in shell history.
- **Confirmed gaps, not confirmed leaks:** `.env.local`, `.env.production`, SQLite files outside `data/`, their WAL/SHM sidecars and root review patches are not covered by the present rules. Two root review patches actually appear as untracked. Local ignore rules do not sanitize a manually zipped workspace or remove already tracked data.
- **Suggested future hardening:** Ignore `.env.*` with a later `!.env.example` exception, local SQLite database/sidecar filenames outside `data/`, and narrowly scoped `/*-review.patch` exports. Avoid blanket exclusions for `docs/`, reviews, tests or all patches. Recheck ignored and tracked lists after any policy change. No rule was changed here.

## Prioritized cleanup plan — future actions only

1. **P0 — Preserve and package safely.** Use a reviewed tracked-file allowlist rather than the working directory. Keep local data, real environment files and review exports out. Preserve unmatched patch snapshots and all original audits until reviewed; no deletion is required to submit the current tracked tree.
2. **P1 — Correct the submission record.** Align current commit, test totals and G2 status; label older results by revision. Fix the two missing source index entries and mark local-only historical references. Retain the M3/M6 limitations.
3. **P1 — Prevent accidental inclusion.** Review the suggested ignore patterns and clarify admin seeding, simulator alias, environment loading and phone instructions. Keep `package-lock.json`, `.env.example`, core sources, tests and evidence.
4. **P2 — Improve navigation.** Prioritize evaluator docs and decide which historical reviews merit a dated archive. Do not delete evidence merely because it overlaps newer reports.
5. **Before actual submission, separately authorized:** verify a clean checkout, run both suites, and record deployed latency and approved provider evidence when available. No such actions were taken in this audit.
