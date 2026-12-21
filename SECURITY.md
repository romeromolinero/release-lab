# Security boundaries

This is a local learning environment for one trusted operator. Keep it on loopback. Do not expose it on a public IP, through a public tunnel or to a shared network. The dashboard reads deployment metadata without authentication.

| Risk | Current control | Remaining limitation |
| --- | --- | --- |
| Unauthorized route changes | Random 32-byte token, owner-only file, bearer header on writes, no cookies, no cross-origin grants | A local user with filesystem or Docker access can retrieve the token. All operators share one identity |
| Leaking credentials | No tokens in URLs or API output. Browser holds the token in memory. Server returns no-store responses. Only static allowlisted files are served | A compromised client, extension or recording can capture the token |
| Redirecting probes | The request can name only three compiled-in targets. No shell, Docker socket or arbitrary URL input. Timeout and response identity checks | A compromised internal service could spoof its expected response |
| Conflicting changes | Mandatory revision, a single writer and immutable routing snapshots | A second gateway would require a shared transactional store |
| Host exposure | Compose binds the gateway to loopback. Workers share an internal network. Non-root UID, read-only root, dropped capabilities, no new privileges, bounded memory and process count | Local process mode has separate loopback ports and lacks container isolation |
| CI dependency risk | Read-only workflow permissions, no persisted checkout credentials, actions pinned by commit, Dependabot, SPDX SBOM and rejection of fixable critical findings | Base image tags can move. Scanner data can be stale. Findings without fixes and lower severities require review |

## Verify the controls

Run `python3 -m unittest discover -s tests -v`. Inspect [HTTP failure cases](tests/test_release.py) and [policy regressions](tests/test_policy.py). To check the actual Compose configuration without starting containers, use a Bash shell with `set -o pipefail` and run `docker compose config --format json | python3 scripts/policy.py`.

This validator checks a deliberately narrow set of properties for this repository. A passing result is not a general container security assessment. The [runbook](docs/runbook.md) covers token rotation. Keep logs, credentials and sensitive incident details out of public issues.
