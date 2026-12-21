"""Disposable CI environment only. The previous traffic test left Blue active."""
import json
import os
from pathlib import Path
import subprocess
import threading
import time
from urllib.parse import urlencode
from urllib.request import urlopen

from playwright.sync_api import sync_playwright
from smoke import check, operator_key, send, URL

GRAFANA = 'http://127.0.0.1:3000'
OUT = Path('build/incident')


def check_logs():
    query = urlencode({'query': '{service_name="release-lab"} |= "readiness_failed"'})
    for _ in range(45):
        try:
            with urlopen(GRAFANA + '/api/datasources/proxy/uid/lab-loki/loki/api/v1/query_range?' + query,
                         timeout=5) as response:
                for stream in json.load(response)['data']['result']:
                    for _, line in stream['values']:
                        event = json.loads(line)
                        check(set(event) == {'at', 'action', 'target', 'active', 'revision', 'reason'}, 'schema')
                        if event['action'] == 'rollback' and event['target'] == 'green' and event['revision'] == 2:
                            print('PASS  rollback rejection in Loki via Grafana')
                            return
        except OSError:
            pass
        time.sleep(2)
    raise SystemExit('No matching rollback event in Loki')


def traffic(done):
    while not done.wait(.2):
        send('/live')


def rehearse():
    key = operator_key()
    state = send('/api/state')
    check((state['active'], state['previous'], state['revision']) == ('blue', 'green', 2), 'CI fixture')
    time.sleep(23)
    try:
        subprocess.run(['docker', 'compose', 'stop', 'green'], check=True)
        time.sleep(12)
        response = send('/api/rollback', 503, key, 2)
        check(response['outcome'] == 'gate_failed' and response['revision'] == 2, 'rollback gate')
        check(send('/live')['slot'] == 'blue', 'active route')
        time.sleep(15)
    finally:
        subprocess.run(['docker', 'compose', 'start', 'green'], check=True)
    check_logs()
    time.sleep(25)
    check(any(s['name'] == 'green' and s['ready'] for s in send('/api/state')['slots']), 'green recovery')
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        page = browser.new_page(viewport={'width': 1440, "height": 1230}, device_scale_factor=1.5)
        page.goto(URL)
        page.locator('#events li').first.wait_for()
        page.wait_for_function("document.querySelector('#blocks').textContent !== '—'")
        page.screenshot(path=OUT / 'route.png', full_page=True)
        page.goto(URL + "/?lang=en")
        page.locator("#events li").first.wait_for()
        page.wait_for_function("document.querySelector('#blocks').textContent !== '—'")
        page.screenshot(path=OUT / "route-en.png", full_page=True)
        page.goto(GRAFANA + '/d/release-lab-ops/release-lab?from=now-2m&to=now&theme=dark&kiosk')
        page.get_by_text('Lectura de métricas', exact=True).first.wait_for(timeout=60000)
        page.wait_for_timeout(6000)
        page.screenshot(path=OUT / 'incident.png')
        browser.close()


if __name__ == '__main__':
    check(os.getenv('GITHUB_ACTIONS') == 'true', 'Disposable runner only')
    done = threading.Event()
    threading.Thread(target=traffic, args=(done,), daemon=True).start()
    try:
        rehearse()
    finally:
        done.set()
