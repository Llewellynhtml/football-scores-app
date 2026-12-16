# Firebase Realtime Database architecture

Firebase is a derived fan-out layer; Cloud SQL remains authoritative and solely owns provider quota.

## Projection

Use compact paths such as `/live/v1/fixtures/{fixtureId}`, `/live/v1/leagues/{leagueId}/{fixtureId}` and `/live/v1/meta`. Records include IDs, score/status/elapsed, `version`, `sourceUpdatedAt`, `publishedAt` and a schema version. Avoid duplicating full relational/provider payloads.

## Transactional outbox

Add a future immutable migration `004+` with an outbox containing event ID, aggregate/fixture ID, monotonically increasing version, compact payload, state, attempt count, `available_at`, timestamps and a unique `(aggregate_id, version)` key. Insert the event in the same Cloud SQL transaction as the authoritative update.

A private publisher claims a bounded batch, writes through the Firebase Admin SDK using Application Default Credentials, and marks success. Version checks prevent stale retries from overwriting newer state. Failed rows use bounded exponential retry; reconciliation compares the newest SQL version to Firebase.

## Client and security model

- Only server identities write.
- Security Rules expose only approved live paths; deny diagnostics, outbox, credentials and internal metadata.
- Add App Check and authentication before personalized paths.
- Use `onValue`/child listeners narrowly and always unsubscribe during cleanup.
- Display freshness; fall back to cached HTTP polling when updates are stale/unavailable.
- Test rules, retry ordering, reconnect and listener cleanup with the Emulator Suite.
- Track stored bytes, downloaded bytes and listener fan-out; cap record size and retention.

See [Realtime Database](https://firebase.google.com/docs/database), [web reads/writes](https://firebase.google.com/docs/database/web/read-and-write), [Security Rules](https://firebase.google.com/docs/database/security) and [Emulator Suite](https://firebase.google.com/docs/emulator-suite/connect_rtdb). The API-Football Firebase article is architectural guidance, not a substitute for quota-safe server ingestion: [integration tutorial](https://www.api-football.com/news/post/how-to-use-firebase-with-api-football-real-time-data-integration).
