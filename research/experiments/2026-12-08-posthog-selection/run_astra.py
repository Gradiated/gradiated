"""Run a frozen Astra harness with a shared provider cooldown and bounded concurrency."""
import contextlib
import fcntl
import os
from pathlib import Path
import random
import runpy
import sys
import time

import requests

root = Path(os.environ["TSEL_GATE_STATE"])
root.mkdir(exist_ok=True, parents=True)
slots = int(os.environ.get("TSEL_GATE_SLOTS", "4"))
if not 1 <= slots <= 12:
    raise ValueError("TSEL_GATE_SLOTS must be between 1 and 12")
original = requests.post


def cooldown(wait=0):
    with (root/"cooldown").open("a+") as fp:
        fcntl.flock(fp, fcntl.LOCK_EX)
        fp.seek(0)
        until = float(fp.read() or 0)
        if wait > 0:
            until = max(until,time.time()+wait)
            fp.seek(0)
            fp.truncate(0)
            fp.write(str(until))
        return until


@contextlib.contextmanager
def permit():
    while True:
        seconds = cooldown()-time.time()
        if seconds > 0:
            time.sleep(min(seconds+random.random(),45))
            continue
        slot = None
        for i in range(slots):
            candidate = (root/f"slot-{i}").open("a")
            try:
                fcntl.flock(candidate, fcntl.LOCK_EX | fcntl.LOCK_NB)
                slot = candidate
                break
            except BlockingIOError:
                candidate.close()
        if slot:
            try:
                yield
            finally:
                slot.close()
            return
        time.sleep(random.uniform(.35,.8))


def request(*args, **kwargs):
    for attempt in range(6):
        with permit():
            response = original(*args, **kwargs)
            if response.status_code != 429 and response.status_code < 500:
                return response
            try:
                delay = float(response.headers.get("Retry-After","0"))
            except ValueError:
                delay = 0
            delay = max(delay,min(240,8*2**attempt)) + random.random()*3
            cooldown(delay)
            print("Gateway transport",response.status_code,"cooldown seconds",round(delay),flush=True)
    return response


if __name__ == "__main__":
    requests.post = request
    script = Path(sys.argv.pop(1)).resolve()
    sys.argv[0] = str(script)
    runpy.run_path(str(script),run_name="__main__")
