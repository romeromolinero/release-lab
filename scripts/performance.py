#!/usr/bin/env python3
"""Single-operator rehearsal on Linux. Only this process holds the operator token."""
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from smoke import check, operator_key, send


def percentile(values, p):
    xs = sorted(values)
    i = (len(xs) - 1) * p / 100
    lower = int(i)
    return round(xs[lower] + (xs[min(lower+1, len(xs)-1)] - xs[lower]) * (i-lower), 3)


def summary(samples):
    times = [s[3] for s in samples]
    return dict(count=len(times), errors=sum(s[2] == 'error' for s in samples),
                **{'p' + str(p): percentile(times, p) for p in (50, 90, 95, 99)})


def report(samples, passed):
    start = min(s[0] for s in samples)
    buckets = {}
    for sample in samples:
        buckets.setdefault((sample[0]-start)//1000, []).append(sample)
    series = [dict(second=k, vus=len({x[1] for x in group}), blue=sum(x[2]=='blue' for x in group),
                   green=sum(x[2]=='green' for x in group), **summary(group))
              for k, group in sorted(buckets.items())]
    slots = {name:summary(group) for name in ('blue','green')
             if (group := [s for s in samples if s[2] == name])}
    return dict(start=datetime.fromtimestamp(start/1000, timezone.utc).isoformat(),
                passed=passed, slots=slots, series=series, **summary(samples))


def run():
    key = operator_key()
    original = send('/api/state')
    initial, rev = original['active'], original['revision']
    other = 'green' if initial == 'blue' else 'blue'
    check(all(s['ready'] for s in original['slots'] if s['name'] in ('blue','green')), 'both routes required')
    cmd = ['docker','run','--rm','--network=host','--read-only','--cap-drop=ALL',
           '--security-opt=no-new-privileges','--tmpfs','/tmp','-i','grafana/k6:1.6.1',
           'run','--no-usage-report','--log-output=stdout','--log-format=raw','--quiet','-']
    samples = []
    promoted = restored = False
    with open('scripts/load.js') as script, subprocess.Popen(cmd, stdin=script, stdout=subprocess.PIPE,
                                                            text=True) as process:
        try:
            for line in process.stdout:
                if not line.startswith('LAB '):
                    continue
                sample = json.loads(line[4:])
                samples.append(sample)
                elapsed = sample[0] - samples[0][0]
                if elapsed >= 12000 and not promoted:
                    send('/api/promote/' + other, 200, key, rev)
                    promoted = True
                    print('Promoted', other, flush=True)
                if elapsed >= 28000 and promoted and not restored:
                    send('/api/rollback', 200, key, rev + 1)
                    restored = True
                    print('Restored', initial, flush=True)
        finally:
            if promoted and not restored:
                state = send('/api/state')
                if state['active'] == other and state['revision'] == rev + 1:
                    send('/api/rollback', 200, key, rev + 1)
    check(samples and process.returncode in (0, 99), 'k6 did not complete')
    state = send('/api/state')
    check(restored and state['active'] == initial and state['revision'] == rev+2, 'verify /api/state')
    result = report(samples, process.returncode == 0)
    check(len(result['slots']) == 2, 'missing route samples')
    data = json.dumps(result, allow_nan=False)
    Path('build').mkdir(exist_ok=True)
    Path('build/performance.json').write_text(data)
    subprocess.run(['docker','compose','exec','-T','gateway','sh','-ec',
                    'cat > /data/performance.tmp && mv /data/performance.tmp /data/performance.json'],
                   input=data, text=True, check=True)
    print({k:v for k,v in result.items() if k != 'series'})
    check(result['passed'], 'threshold failed, inspect the report')


if __name__ == '__main__':
    run()
