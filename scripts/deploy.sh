#!/usr/bin/env bash
# Intended only for the local Compose project. The route and token survive redeployments.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose config --format json | python3 scripts/policy.py
docker compose build gateway
docker compose up -d --wait --wait-timeout 120
curl --fail --silent --show-error --max-time 5 http://127.0.0.1:8080/live
printf '\nRelease Lab is ready on http://127.0.0.1:8080\n'
printf 'To exercise promotion and rollback run python3 scripts/smoke.py --compose\n'
