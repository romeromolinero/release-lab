#!/usr/bin/env python3
"""Run the same four JVMs on loopback for local development and black-box tests."""
import contextlib
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "build" / "classes"
SLOTS = ("blue", "green", "preview")


def compile_java():
    OUT.mkdir(parents=True, exist_ok=True)
    subprocess.run(["java", "-m", "jdk.compiler/com.sun.tools.javac.Main", "-source", "21", "-target", "21",
                    "-Xlint:all", "-Werror", "-d", str(OUT), *sorted((ROOT / "src/lab").glob("*.java"))],
                   check=True)


def stop(p):
    if p.poll() is None:
        p.terminate()
        try:
            p.wait(timeout=4)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()


def wait_ready(url, process):
    for _ in range(150):
        if process.poll() is not None:
            raise RuntimeError(f"Child process exited on startup ({process.returncode})")
        try:
            with urllib.request.urlopen(url + "/healthz", timeout=1) as r:
                if r.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError):
            time.sleep(.1)
    raise RuntimeError(f"Timed out starting {url}")


class Lab:
    def __init__(self, base, data):
        self.base = base
        self.data = data
        self.url = f"http://127.0.0.1:{base}"
        self.children = {}

    def start(self, name):
        port = self.base if name == "gateway" else self.base + 1 + SLOTS.index(name)
        args = ["lab.Gateway", str(port), self.data] if name == "gateway" else ["lab.Slot", name, str(port)]
        env = dict(os.environ, LAB_PORT=str(self.base), LAB_NETWORK="local", LAB_BIND="127.0.0.1")
        p = subprocess.Popen(["java", "-Xmx96m", "-cp", OUT, *args], cwd=ROOT, env=env)
        self.children[name] = p
        wait_ready(f"http://127.0.0.1:{port}", p)

    @contextlib.contextmanager
    def running(self):
        try:
            for name in (*SLOTS, "gateway"):
                self.start(name)
            yield self
        finally:
            for p in reversed(list(self.children.values())):
                stop(p)


if __name__ == "__main__":
    os.umask(0o077)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    compile_java()
    lab = Lab(int(os.getenv("LAB_PORT", "8080")), ROOT / ".lab")
    try:
        with lab.running():
            print(f"Release Lab   {lab.url}\nOperator token   cat .lab/operator.token\nCtrl+C to stop", flush=True)
            while all(p.poll() is None for p in lab.children.values()):
                time.sleep(1)
            raise SystemExit("A service exited unexpectedly")
    except KeyboardInterrupt:
        pass
