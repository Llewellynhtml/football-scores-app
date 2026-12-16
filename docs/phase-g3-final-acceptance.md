# Phase G3 final acceptance

Accepted commit: `2e6431a36cf228aa28ed0f8468cd25f7477c3edd` on `feat/phase1b-persistent-football-cache`.

## Integrity

| Engine/order | SHA-256 |
|---|---|
| MariaDB `001` | `b1d4dd0a3f19abc76b153eb15322b09b763432ba2cd3e487b171ce4c3dbb9151` |
| Shared `002` | `14ebf7f03af20d198af541c8e21d0dd2c0d916cf39780c9bb57206e1ae5b55a4` |
| Shared `003` | `9e2dbeb0d3d71b6ef76a8c069285b03d1a15e008c6285cc85b2d06ba8ca1218b` |
| MySQL `001` | `cb2bbc2a2624866fe07329045f9ae7f9569f565b66c1171e7eb810c922233f7f` |

All migrations, history validation, session initialization, constraints, timestamps, adapter contracts, leases, quotas, two-instance load, restart, outage/recovery and isolated restoration passed on MariaDB once and MySQL twice independently. MySQL metadata returned one six-digit precision row and exact microsecond round-trip.

## Recorded CI measurements

| Lane | Cold p50/p95/p99/max ms | Warm p50/p95/p99/max ms |
|---|---|---|
| MariaDB | 17.08 / 261.18 / 263.93 / 265.75 | 15.16 / 19.20 / 19.27 / 19.27 |
| MySQL push | 20.10 / 282.17 / 297.01 / 297.39 | 19.64 / 21.95 / 22.36 / 22.36 |
| MySQL PR | 21.78 / 283.44 / 287.47 / 289.19 | 18.02 / 29.13 / 29.94 / 29.94 |

Each lane ran 200 cold and 40 warm requests with zero failures, exactly one cold provider request, zero additional warm requests, zero pool timeouts and zero database errors. Restart persistence and controlled database-outage `503` recovery passed. Restoration reproduced seven tables and payload digest `28685ca5a8cb0c82526a6e0c619700eb83d7370329198b94de0c4f454f1c2033`.

The reported 0.234375 MiB / 3072 MiB capacity (0.00763%) is a CI parameter, not hosted capacity. Container results do not establish Cloud SQL performance, limits, backups or production readiness.
