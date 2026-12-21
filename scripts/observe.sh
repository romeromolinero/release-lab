#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
compose=(docker compose -f compose.yaml -f compose.observe.yaml)
case "${1:-start}" in
  stop) "${compose[@]}" rm -sf prometheus grafana loki alloy; exit ;;
  start)
    curl -fsS http://127.0.0.1:8080/metrics | grep 'release_lab_slot_ready{' >/dev/null || {
      echo 'Run bash scripts/deploy.sh first.' >&2
      exit 1
    }
    "${compose[@]}" up -d --no-deps prometheus grafana loki alloy ;;
  *) echo 'Usage: bash scripts/observe.sh [start|stop]' >&2; exit 2 ;;
esac
for attempt in {1..60}; do
  if ! curl -fs --max-time 3 http://127.0.0.1:3000/api/datasources/proxy/uid/lab-loki/loki/api/v1/labels >/dev/null; then
    sleep 2
    continue
  fi
  if curl -fs --max-time 3 http://127.0.0.1:3000/api/dashboards/uid/release-lab-ops >/dev/null &&
     curl -fs --max-time 4 -G http://127.0.0.1:3000/api/datasources/proxy/uid/lab-prom/api/v1/query --data-urlencode 'query=release_lab_active == 1' |
       python3 -c 'import json,sys; sys.exit(len(json.load(sys.stdin)["data"]["result"]) != 1)' 2>/dev/null; then
    echo 'PASS  Grafana dashboard and active route via Prometheus and Loki labels'
    echo 'http://127.0.0.1:3000/   http://127.0.0.1:9090/alerts'
    exit 0
  fi
  sleep 2
done
"${compose[@]}" ps -a
echo 'Check monitoring logs with docker compose -f compose.yaml -f compose.observe.yaml logs --tail 30 prometheus grafana loki alloy' >&2
exit 1
