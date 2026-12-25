"""Exercise the real pilot routes against a clean, local database."""

import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'pilot'))
from server import make_server


class PilotRoutes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.server = make_server(0, Path(tmp.name) / 'test.sqlite')
        cls.addClassCleanup(cls.server.server_close)
        thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(cls.server.shutdown)

    def get(self, path, role=None):
        conn = HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        try:
            headers = {'Authorization': 'Bearer ' + self.server.keys[role]} if role else {}
            conn.request('GET', path, headers=headers)
            response = conn.getresponse()
            return response.status, response.read()
        finally:
            conn.close()

    def test_serves_checked_in_role_pages_and_assets(self):
        for role in ('barista', 'driver', 'manager'):
            source = (ROOT / role / 'index.html').read_bytes()
            self.assertIn(b'data-pilot="static"', source)
            active = source.replace(b'data-pilot="static"', b'data-pilot="local"', 1)
            for suffix in ('', '/', '/index.html'):
                self.assertEqual(self.get('/' + role + suffix), (200, active))
            for asset in ('app.js', 'styles.css'):
                file = ROOT / role / asset
                self.assertEqual(self.get(f'/{role}/{asset}'), (200, file.read_bytes()))
        for asset in ('api.js', 'branding.css'):
            self.assertEqual(self.get('/shared/' + asset), (200, (ROOT / 'shared' / asset).read_bytes()))

    def test_only_pilot_assets_are_served(self):
        for path in ('/', '/index.html', '/app.js', '/apps_script_full.gs', '/pilot/catalog.json',
                     '/pilot/pilot.sqlite', '/pilot/server.py', '/tests/pilot/browser.py'):
            self.assertEqual(self.get(path)[0], 404, path)

    def test_each_role_link_is_specific_to_its_api(self):
        for role in ('barista', 'driver', 'manager'):
            self.assertEqual(self.get('/api/' + role)[0], 403)
            for key_role in ('barista', 'driver', 'manager'):
                status, _ = self.get('/api/' + role, key_role)
                self.assertEqual(status, 200 if role == key_role else 403)
