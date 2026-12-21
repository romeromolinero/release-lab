# Security boundaries

This is a local learning environment for one trusted operator. Keep it on loopback. Do not expose it on a public IP, through a public tunnel or to a shared network. The dashboard reads deployment metadata without authentication.

| Risk | Current control | Remaining limitation |
| --- | --- | --- |
| Unauthorized route changes | Random 32-byte token, owner-only file, bearer header on writes, no cookies, no cross-origin grants | A local user with filesystem or Docker access can retrieve the token. All operators share one identity |
| Leaking credentials | No tokens in URLs or API output. Browser holds the token in memory. Server returns no-store responses. Only static allowlisted files are served | A compromised client, extension or recording can capture the token |
| Redirecting probes | The request can name only three compiled-in targets. No shell, Docker socket or arbitrary URL input. Timeout and response identity checks | A compromised internal service could spoof its expected response |
| Conflicting changes | Mandatory revision, a single writer and immutable routing snapshots | A second gateway would require a shared transactional store |
| Host exposure | Compose binds the gateway to loopback. Workers share an internal network. Non-root UID, read-only root, dropped capabilities, no new privileges, bounded memory and process count | Local process mode has separate loopback ports and lacks container isolation |
| CI dependency risk | Read-only workflow permissions, no persisted checkout credentials, actions pinned by commit, base images pinned by digest, Dependabot, SPDX SBOM and a gate for fixable High and Critical findings | OS package repositories and scanner data change over time. Findings without fixes and lower severities require review |

## A green build still had packages to patch

The [first successful container job](https://github.com/romeromolinero/release-lab/actions/runs/50698545297/job/156442236095) passed its Critical threshold. Reading the table showed 17 matches with fixes available across five Ubuntu packages, including curl and wget. Thirteen were rated Medium and four Low. The count is per package and finding, so a shared advisory can appear more than once.

The [Dockerfile](Dockerfile) now starts from the same Temurin digests used for that run and applies Ubuntu updates in the runtime stage. CI builds without the layer cache, generates an SPDX inventory with Syft and scans the image with Grype before bringing up Compose. Fixable High or Critical findings stop the deployment. Compare the table in the [latest run](https://github.com/romeromolinero/release-lab/actions/workflows/checks.yml) with the baseline. A difference may also reflect changes in the vulnerability database.

The scan uses `--only-fixed`. Review the complete report separately when deciding whether to adopt a base image. If Grype is installed locally, run `grype release-lab:local` after building to include advisories without a published fix. Review the Temurin digests when new Java patches ship. Updating Ubuntu packages alone does not update the JRE.

## Verify the controls

Run `python3 -m unittest discover -s tests -v`. Inspect [HTTP failure cases](tests/test_release.py) and [policy regressions](tests/test_policy.py). To check the actual Compose configuration without starting containers, use a Bash shell with `set -o pipefail` and run `docker compose config --format json | python3 scripts/policy.py`.

This validator checks a deliberately narrow set of properties for this repository. A passing result is not a general container security assessment. The [runbook](docs/runbook.md) covers token rotation. Keep logs, credentials and sensitive incident details out of public issues.

## Monitoring boundaries

The gateway writes six controlled fields after a routing decision in Compose. The collector reads only the audit volume, mounted read-only. It has neither the routing volume nor the Docker socket. No raw request headers, tokens or user-provided URLs enter these events. A write failure can leave gaps. This is diagnostic telemetry, not a tamper-proof audit trail.

The gateway rotates the current file at approximately 1 MiB and retains one previous file. Alloy positions and Loki data are temporary. Restarting collectors can replay entries or leave gaps. Query the current route before acting on a log. The monitoring containers have separate version tags and are outside the Java image scan. Loki and Alloy publish no host ports. Local anonymous Grafana readers can inspect operational metadata. Keep the stack on a trusted workstation.
