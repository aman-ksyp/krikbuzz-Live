# AGENTS.md

Guidance for AI agents and developers working in this repository.

## Start every session (in order)

1. Read `AGENTS.md` (this file).
2. Read `.agent/CURRENT_STATE.md`.
3. Read `.agent/LAST_SESSION.md` and `.agent/NEXT_STEPS.md`.
4. Use `.agent/FILE_INDEX.md` to locate only the files relevant to the task.
5. Read only those files. Do **not** scan the whole repository.

## Project in one line

**Krikbuzz Live** — a mobile-first real-time cricket match centre: live scoreboard, ball-by-ball feed, over predictions, leaderboard, fan chat with AI moderation, and grounded AI commentary / Q&A.

## Golden rules

- **Token discipline**: never read the whole codebase; use `FILE_INDEX.md`.
- **Never duplicate large code blocks** inside documentation. Reference file paths and symbols.
- **Understand before modifying**: check `docs/ARCHITECTURE.md` and the relevant source first.
- **Reuse** existing components/utilities/services. Do not rewrite working code.
- **No new dependencies** without a decision entry in `docs/DECISIONS.md`.
- **Do not change DB schema or API contracts silently** — update `docs/DATABASE.md` / `docs/API_REFERENCE.md` first, and note in `DECISIONS.md`.
- **Never claim something works without verification** (run the tests / curl the endpoint).
- **Ask before destructive or irreversible changes.**
- **Do not invent data in AI features**: prompts must be grounded in stored ball data only.

## Task workflow

1. Understand requirement.
2. Identify relevant docs.
3. Identify relevant source files.
4. Short implementation plan.
5. Implement.
6. Run the smallest relevant test (`npm test` or `npm run test:unit`).
7. Verify the result.
8. Update `docs/TASKS.md`, `docs/CHANGELOG.md`, `.agent/CURRENT_STATE.md`, `.agent/NEXT_STEPS.md`.

## Session end

Update `.agent/LAST_SESSION.md`: completed work, files touched, pending tasks, known errors, blockers, **exact next step**.

## Doc map

| File | Purpose |
|---|---|
| `README.md` | Human quickstart & overview |
| `docs/PROJECT_CONTEXT.md` | Problem statement, requirements, scope |
| `docs/ARCHITECTURE.md` | Components, data flow, realtime design |
| `docs/TECH_STACK.md` | Stack + rationale |
| `docs/DATABASE.md` | Persistence schema |
| `docs/API_REFERENCE.md` | HTTP + WebSocket contract |
| `docs/CODING_STANDARDS.md` | Conventions |
| `docs/DECISIONS.md` | ADR-style decision log |
| `docs/TASKS.md` | Task board |
| `docs/CHANGELOG.md` | Change history |
| `docs/KNOWN_ISSUES.md` | Bugs, gaps, limits |
| `docs/TESTING.md` | How to test |
| `.agent/CURRENT_STATE.md` | Live snapshot of the project |
| `.agent/LAST_SESSION.md` | What happened last session |
| `.agent/NEXT_STEPS.md` | Immediate next actions |
| `.agent/BLOCKERS.md` | Open blockers |
| `.agent/FILE_INDEX.md` | Index of every source file |
| `.agent/MODULE_STATUS.md` | Per-module completion status |
