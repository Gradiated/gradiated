from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import engine


class MemoryBudget(unittest.TestCase):
    def test_the_fraction_is_the_budget_over_the_memory_free_now(self):
        for budget, free in [(12, 143000), (46, 100000), (118, 143000)]:
            fraction = engine.memory_fraction(budget, free)
            self.assertLessEqual(fraction * free, budget * 1024)
            self.assertAlmostEqual(fraction * free, budget * 1024, delta=free / 5000)

    def test_the_memory_of_a_model_that_just_exited_is_waited_for(self):
        readings = iter([90000, 120000, 143000, 143000, 1])
        self.assertEqual(engine.settled_free_mib('GPU-a', lambda _: next(readings), wait=0), 143000)

    def test_a_budget_that_does_not_fit_fails_clearly(self):
        with self.assertRaisesRegex(SystemExit, 'needs 51200 MiB of GPU memory, but only 40000 MiB are free'):
            engine.memory_fraction(46, 40000)


class StartupLock(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.environment = {'XDG_CACHE_HOME': self.directory.name}

    def contend(self, device):
        """Another process that takes one GPU's lock, printing when it has it."""
        program = f"""
import sys
sys.path.insert(0, {str(HERE)!r})
import engine
lock = engine.lock_gpu({self.environment!r}, {device!r})
print('locked', flush=True)
"""
        child = subprocess.Popen([sys.executable, '-c', program], stdout=subprocess.PIPE, text=True)
        self.addCleanup(child.stdout.close)
        self.addCleanup(child.wait)
        self.addCleanup(child.kill)
        return child

    def test_a_second_model_on_the_gpu_waits_until_the_first_is_healthy(self):
        healthy = threading.Event()

        class Health(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200 if healthy.is_set() else 503)
                self.end_headers()

            def log_message(self, *_):
                pass

        server = HTTPServer(('127.0.0.1', 0), Health)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        lock = engine.lock_gpu(self.environment, 'GPU-a')
        threading.Thread(target=engine.release_when_healthy, args=(lock, server.server_port), daemon=True).start()

        self.assertEqual(self.contend('GPU-b').stdout.readline(), 'locked\n')
        waiting = self.contend('GPU-a')
        self.assertIn('Waiting for another model', waiting.stdout.readline())
        time.sleep(1.5)
        self.assertIsNone(waiting.poll())
        healthy.set()
        self.assertEqual(waiting.stdout.readline(), 'locked\n')

    def test_a_dead_holder_releases_the_lock(self):
        holder = self.contend('GPU-a')
        self.assertEqual(holder.stdout.readline(), 'locked\n')
        holder.wait(timeout=10)
        self.assertEqual(self.contend('GPU-a').stdout.readline(), 'locked\n')


if __name__ == '__main__':
    unittest.main()
