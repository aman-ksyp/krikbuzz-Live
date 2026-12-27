# DATABASE

Engine: SQLite via Node's built-in `node:sqlite` (`DatabaseSync`). File: `data/krikbuzz.db` (configurable via `DB_PATH`). Schema is created idempotently on boot in `src/db.js`.

## Tables

### `users`
| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `email` | TEXT UNIQUE NOT NULL | lowercased |
| `name` | TEXT NOT NULL | |
| `password_hash` | TEXT NOT NULL | `salt:scryptHex` |
| `role` | TEXT NOT NULL DEFAULT `'fan'` | `fan` \| `admin` |
| `created_at` | INTEGER NOT NULL | epoch ms |

### `matches`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | e.g. `demo` |
| `title` | TEXT NOT NULL | |
| `team_a` / `team_b` | TEXT NOT NULL | |
| `status` | TEXT NOT NULL | `live` \| `completed` |
| `current_innings` | INTEGER NOT NULL DEFAULT 1 | |
| `current_over` | INTEGER NOT NULL DEFAULT 0 | 0-based over number |
| `last_seq` | INTEGER NOT NULL DEFAULT 0 | last assigned ball seq |
| `created_at` | INTEGER NOT NULL | |

### `balls`
| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `match_id` | TEXT NOT NULL FK matches(id) | |
| `seq` | INTEGER NOT NULL | monotonic per match, starts at 1 |
| `innings` | INTEGER NOT NULL | 1 or 2 |
| `over_number` | INTEGER NOT NULL | 0-based |
| `ball_in_over` | INTEGER NOT NULL | 1..6 legal, extras repeat |
| `batsman` | TEXT NOT NULL | |
| `bowler` | TEXT NOT NULL | |
| `runs` | INTEGER NOT NULL DEFAULT 0 | runs off the bat |
| `extras` | INTEGER NOT NULL DEFAULT 0 | |
| `extra_type` | TEXT | `wide` \| `noball` \| null |
| `wicket` | INTEGER NOT NULL DEFAULT 0 | 0/1 |
| `wicket_type` | TEXT | |
| `legal` | INTEGER NOT NULL DEFAULT 1 | 0 for wide/no-ball |
| `commentary` | TEXT | AI one-liner |
| `created_at` | INTEGER NOT NULL | |

`UNIQUE(match_id, seq)`.

### `predictions`
| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `match_id` | TEXT NOT NULL | |
| `user_id` | INTEGER NOT NULL | |
| `innings` | INTEGER NOT NULL | |
| `over_number` | INTEGER NOT NULL | |
| `bucket` | TEXT NOT NULL | `0-5` \| `6-10` \| `11+` |
| `points` | INTEGER | null until scored |
| `scored` | INTEGER NOT NULL DEFAULT 0 | |
| `created_at` | INTEGER NOT NULL | |

`UNIQUE(match_id, user_id, innings, over_number)` — one prediction per fan per over.

### `chat_messages`
| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `match_id` | TEXT NOT NULL | |
| `user_id` | INTEGER NOT NULL | |
| `user_name` | TEXT NOT NULL | denormalised for fast reads |
| `text` | TEXT NOT NULL | moderated |
| `created_at` | INTEGER NOT NULL | |

### `over_scores` (derived, optional)
Over totals are derived from `balls` on demand; no separate table is required. Predictions are scored when the over closes.

## Indexes
- `idx_balls_match_seq (match_id, seq)`
- `idx_predictions_match_over (match_id, innings, over_number)`
- `idx_chat_match_id (match_id, id)`

## Migration strategy
`src/db.js` applies additive changes using `CREATE TABLE IF NOT EXISTS` and guarded `ALTER TABLE` statements. There is no migration framework. Document schema changes here before rollout, including upgrade and recovery steps for incompatible changes.

## Reset semantics (demo match)
- `store.resetMatch(matchId)` deletes rows in `balls` and `predictions` for that match and resets `matches.current_innings=1, current_over=0, status='live'` inside a transaction.
- `matches.last_seq` is **not** reset; `seq` continues to grow across cycles so replay `since` cursors remain valid.
