# Krikbuzz Live architecture

## System diagram

```mermaid
flowchart LR
  Browser[Mobile or desktop browser] -->|REST| API[Express API]
  API --> Service[Match service]
  Timer[Demo simulator] --> Service
  Service -->|Atomic delivery and scoring| Store[(PostgreSQL on Render deployment / SQLite locally)]
  Service -->|After commit| Hub[WebSocket hub]
  Hub -->|Live events and replay| Browser
  Service -->|Stored match facts| AI[Commentary and Q&A]
  AI -->|Commentary update| Hub
```

## Data model

- Each **match** owns an ordered log of **balls**. The pair `(match_id, seq)` identifies a delivery. The sequence keeps increasing even when the demo resets.
- **Users** submit **predictions** for a match, innings and over. Each fan gets one pick per target over. Scored predictions determine leaderboard totals; the leaderboard is not a separate table.
- **Chat messages** belong to a user and match. Accepted messages are stored before broadcast.

See the [schema and constraints](docs/DATABASE.md) and [HTTP and WebSocket contracts](docs/API_REFERENCE.md).

## Trade-offs

- One Node.js process owns the simulator and socket rooms. This keeps ordering simple, but multiple replicas would need a coordinated writer and shared event distribution.
- PostgreSQL provides persistent storage for the hosted demo. SQLite keeps local setup simple, but synchronous writes limit throughput. Demo resets clear balls and predictions rather than archiving past matches.
- Clients reconnect with their last sequence to recover missed deliveries. Commentary starts with deterministic text so an external provider cannot delay the live score. Enrichment can arrive later or fall back to local output.

[Detailed event flow and scaling limits](docs/ARCHITECTURE.md) · [AI usage and safeguards](docs/AI_USAGE_LOG.md) · [Verification results](docs/COMPLIANCE.md)
