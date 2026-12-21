# Why separate deployment from traffic?

[Home](../README.md) · [Runbook](runbook.md) · [Threat model](../SECURITY.md)

Compose starts four JVMs. The gateway serves the UI, checks release identities and routes the one public data endpoint. Blue and Green are two eligible versions. Preview is a deliberately broken candidate. The same image has four entry points selected by command arguments.

```mermaid
flowchart TD
    UI["Dashboard"] -->|GET state, POST change| G["Java gateway"]
    C["External HTTP reader"] -->|GET /live| G
    G -->|Atomic replacement| S["Local routing snapshot"]
    G -->|Probe or read| B["Blue 1.0.0"]
    G -->|Probe or read| V["Green 1.1.0"]
    G -->|Readiness fails| R["Preview 1.2.0-rc.1"]
```

## What a promotion guarantees

1. Only a client with the local operator token can request a change. The caller supplies a quoted route revision in `If-Match`. The dashboard captures the revision when the operator opens the confirmation dialog.
2. [Ledger](../src/lab/Ledger.java) serializes writes. A competing write that already changed the revision makes the later request stale. Readers take an immutable snapshot without waiting for a candidate probe.
3. [Slot](../src/lab/Slot.java) checks `/readyz` and then `/version`. Both must return HTTP 200 and the exact expected identity. Requests use fixed URLs, timeouts and no redirects. A failed gate leaves the active and previous destinations and revision untouched. It records a blocked event.
4. The ledger writes a temporary file beside the old file, atomically replaces the latter, then publishes the new in-memory snapshot. If the write fails, live readers keep the old snapshot. A restart reloads the route, previous slot and up to 50 events.
5. The gateway forwards a fresh read to the active worker's `/version` endpoint for every `/live` request. The `X-Route-Revision` header identifies the snapshot used. An in-flight read may complete on the older route.

Rollback rechecks the previous target. A successful rollback advances the revision and makes the old active target the next possible rollback. Queued writers can delay other writers while probing. This is acceptable for a single-operator lab.

## HTTP contract

| Verb and route | Access | Result |
| --- | --- | --- |
| `GET /api/state` | Reader | Routing revision, active and previous slots, recent events and current readiness probes |
| `GET /api/access` | Reader | Whether the supplied bearer token is valid |
| `GET /live` | Reader | Active worker's identity or 503 if unavailable |
| `GET /healthz` | Reader | Gateway process liveness, independent of the worker |
| `GET /metrics` | Reader | Revision, active route, readiness probes, live requests, failures, backend duration histogram, unauthorized writes and blocked changes by action |
| `POST /api/promote/{slot}` | Operator | Validate a fixed candidate and change the route |
| `POST /api/rollback` | Operator | Switch back if the previous instance still passes both checks |

POST requests take no input body. For revision zero, use `If-Match: "0"` and a local `Authorization: Bearer …` token. This is a route generation check. It is not a cache validator for the live latency and event fields of `/api/state`.

| HTTP | Meaning | Operator action |
| --- | --- | --- |
| 401 | Token missing or invalid | Read the local token in a private terminal |
| 404 / 405 | Unknown slot, path or method | Check the documented route and verb |
| 409 | Already active or no rollback target | Read current and previous destinations |
| 412 / 428 | Stale or absent revision | Reload state and make a fresh decision |
| 500 | Could not persist state | Check disk space and volume permissions |
| 503 | Candidate rejected or active worker unavailable | Identify the failing path before changing anything |

## Scope of the evidence

Readiness proves an instant in time. A worker can still fail after promotion. This gateway reports the failure and relies on an explicit operator decision. A single JVM and local filesystem cannot coordinate multiple gateway replicas. Atomic replacement does not promise durability across a power cut. Fixed identities keep the exercise deterministic, and the audit history is bounded and editable by the machine owner.

A production design would need authenticated users, role separation, TLS, immutable artifacts by digest, a transactional revision shared across replicas, an external audit sink and a rollback policy tied to real application error rates. The sample intentionally does not auto-promote a candidate just because the previous version went down.
