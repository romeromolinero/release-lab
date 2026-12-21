# Release Lab

[**Álvaro Romero Molinero**](https://github.com/romeromolinero) · [![Release checks](https://github.com/romeromolinero/release-lab/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/romeromolinero/release-lab/actions/workflows/checks.yml)

[Español](README.es.md) · [Architecture & failure modes](docs/design.md) · [Security boundaries](SECURITY.md) · [Mobile view](docs/mobile-en.png) · [Workflow](.github/workflows/checks.yml)

**What if the version you're rolling back to is also unhealthy?** That's the case I wanted to test here after working on Java services and deployment pipelines.

Switch traffic to Green and back to Blue. Stop Green and try to roll back. The Java 21 gateway checks Green before changing the route. If that check fails, Blue keeps serving requests. Watch the dashboard or follow `/live` in a second terminal. [Try the failure drill](docs/incident.md).

### Switching routes under load

![Blue and Green response times in the dark performance view](docs/load-en.png)

In [one 40-second rehearsal](https://github.com/romeromolinero/release-lab/actions/runs/50849263506), k6 recorded 942 valid responses. Each bar shows the dominant route for one second. The p95 was 2.06 ms, while the p99 reached 41.69 ms. This single-runner result does not predict production capacity.

After deploying with Compose on Linux, run `python3 scripts/performance.py --compose` as the only operator. It switches routes and rolls back. Open [Performance](http://127.0.0.1:8080/?lang=en&theme=dark#load) to inspect your run.

[Load script](scripts/load.js) · [JSON report](docs/performance.json) · [Light theme](docs/load-es.png) · [Methodology in Spanish](docs/performance.md)

### One incident, two views

[English interface](docs/route-en.png) · [Spanish interface](docs/route.png) · [Browser test](docs/dashboard-en.png) · [CI evidence](https://github.com/romeromolinero/release-lab/actions/runs/50842814941)

![Release Lab showing the rejected rollback to Green and the unchanged Blue route](docs/route-en.png)

**What happened?** Blue is serving traffic at revision 2. A rollback to Green failed its readiness check. Green has recovered by the time the browser takes this screenshot. The rejected attempt remains in the activity feed.

![Grafana with the standby outage, blocked rollback, traffic and gateway log](docs/incident.png)

**How do we know?** Follow the gap in Green's readiness, the rollback counter and the log at the bottom. Prometheus samples the current state. Alloy forwards the gateway's decision to Loki. Both screenshots come from the same [automated drill](scripts/incident.py).

[Replay the incident in Spanish](docs/incident.md) · [Inspect the Java decision](src/lab/Ledger.java) · [Review the monitoring boundaries](SECURITY.md#monitoring-boundaries)

## One observed run

A local reader sent **49 GET requests** to `/live` across three routing revisions. It observed 13 responses from Blue, 25 from Green and 11 from Blue after rollback. All matched the expected destination for their revision. Preview failed its probe and received no live traffic. [Raw sample](docs/traffic.local.json) · [Reproduce the measurement](scripts/traffic.py).

The count varies with timing. This small, single-reader run on four local JVMs cannot establish an availability target.

## Run it

```bash
git clone https://github.com/romeromolinero/release-lab.git
cd release-lab
```

On Linux or WSL2, open the repository root. Choose **one** option.

| Mode | Prerequisites | Start | Read the local operator token |
| --- | --- | --- | --- |
| Containers | Docker Engine, Compose v2 with `--wait`, Bash, Python 3.11+, curl | `bash scripts/deploy.sh` | `docker compose exec -T gateway cat /data/operator.token` |
| JVMs | JDK 21, Python 3.11+ | `python3 scripts/local.py` | `cat .lab/operator.token` in another terminal |

Open [127.0.0.1:8080](http://127.0.0.1:8080). Choose [English](http://127.0.0.1:8080/?lang=en) or [Spanish](http://127.0.0.1:8080/?lang=es). Switching languages reloads the page and clears operator access. Leave the token out of screenshots and command history. The local process option uses ports 8080–8083. Compose publishes only port 8080 on loopback.

1. Open **GET /live**. A fresh environment responds with `{"slot":"blue","version":"1.0.0"}`.
2. Select **Promover** on Green. Paste the token and confirm. Refresh `/live` to verify the response comes from Green.
3. Select **Probar bloqueo** for Preview. Its process is alive but its readiness endpoint responds with 503. Check the activity log and the unchanged revision.
4. Select **Revertir**. The gateway checks Blue again before sending it live traffic.
5. Run `python3 scripts/traffic.py --compose` for an automated drill. Use `--local` for JVMs on the default port. The drill changes the route twice, returns to the starting **slot** on success and keeps the new history.

Stop with `docker compose down` or Ctrl+C. Both modes persist their own routing state and token. [Operations and recovery](docs/runbook.md).

## What to inspect

| Question | Implementation | Evidence |
| --- | --- | --- |
| Can two browser tabs overwrite each other? | [Revision check under a single writer](src/lab/Ledger.java) | [Concurrent POSTs](tests/test_release.py) return one 200 and one 412 |
| What if saving a route fails? | [Write, atomically rename, then publish](src/lab/Ledger.java) | A test forces a storage failure and checks the old route |
| Can an operator send the gateway to any URL? | [Three fixed targets](src/lab/Slot.java) and [explicit routes](src/lab/Gateway.java) | Unknown target and access-control tests |
| Can a change expose the workers? | [Compose policy](scripts/policy.py) before startup | [Policy tests](tests/test_policy.py) reject public bindings, host mounts and privilege changes |
| What runs on each push? | [Read-only GitHub Actions workflow](.github/workflows/checks.yml) | HTTP and browser checks, image build, SBOM, Grype gate, disposable Compose environment and traffic verification |

This lab demonstrates a **traffic cutover** between predefined service instances. The dashboard cannot install arbitrary software. It does not manage a cluster, publish images or provision cloud resources. Each worker uses the same small Java runtime with a different role and a fixed response contract.

## Why the image build changed

The first container run passed, but the scan listed 17 package findings with fixes available. [What the original threshold missed and how to check the image](SECURITY.md#a-green-build-still-had-packages-to-patch).

## Verify independently

```bash
python3 -m unittest discover -s tests -v
bash labs/maven-wrapper/reproduce.sh
```

The first command builds the Java code with warnings treated as errors, exercises real HTTP services on temporary state and tests the policy rules. The second runs a separate [offline Maven Wrapper incident reproduction](labs/maven-wrapper/README.md). For the optional browser test, use a virtual environment and follow the [runbook](docs/runbook.md#browser-check).

The bundled Apache Maven Wrapper template retains its upstream [license](labs/maven-wrapper/vendor/apache-maven-wrapper/LICENSE) and [notice](labs/maven-wrapper/vendor/apache-maven-wrapper/NOTICE).

## Optional monitoring

After deploying with Compose, run `bash scripts/observe.sh` for [Grafana](http://127.0.0.1:3000/) and [Prometheus alerts](http://127.0.0.1:9090/alerts). Local anonymous viewing only. See the [standby drill](README.es.md). Run `bash scripts/observe.sh stop` before shutting down the lab.

The interface serves [Manrope](web/OFL.txt) locally under the SIL Open Font License. Counters and mean backend latency cover the gateway process lifetime. The latency is blank until the first request.

[ADR 001 · Navigation and operator session lifetime (Spanish)](docs/adr/001-navigation.md)
