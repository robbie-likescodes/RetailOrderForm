"""Exercise the real pilot routes against a clean, local database."""

import json
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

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

    def request(self, method, path, role=None, headers=None, body=None):
        conn = HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        try:
            headers = dict(headers or {})
            if role:
                headers['Authorization'] = 'Bearer ' + self.server.keys[role]
            conn.request(method, path, headers=headers, body=body)
            response = conn.getresponse()
            return response.status, response.read()
        finally:
            conn.close()

    def get(self, path, role=None):
        return self.request('GET', path, role)

    def test_api_checks_browser_origin_and_fetch_site(self):
        local = f'http://127.0.0.1:{self.server.server_port}'
        for headers in ({'Origin': 'null'}, {'Origin': 'https://example.invalid'},
                        {'Origin': local + '0'}, {'Sec-Fetch-Site': 'same-site'},
                        {'Origin': local, 'Sec-Fetch-Site': 'cross-site'}):
            with self.subTest(headers=headers):
                self.assertEqual(self.request('GET', '/api/driver', 'driver', headers)[0], 403)
                post = {**headers, 'Content-Type': 'application/json'}
                self.assertEqual(self.request('POST', '/api/driver', 'driver', post, b'{}')[0], 403)
        headers = {'Origin': local, 'Sec-Fetch-Site': 'same-origin'}
        self.assertEqual(self.request('GET', '/api/driver', 'driver', headers)[0], 200)

    def test_post_requires_json(self):
        def submit(headers):
            return self.request('POST', '/api/barista', 'barista', headers,
                                b'{"action":"create","payload":null}')[0]

        for headers in ({}, {'Content-Type': 'text/plain'}, {'Content-Type': 'application/x-www-form-urlencoded'}):
            self.assertEqual(submit(headers), 415)
        # JSON with a charset reaches the application payload validator.
        self.assertEqual(submit({'Content-Type': 'application/json; charset=UTF-8'}), 400)

    @patch('orders.now', return_value=datetime(2026, 7, 24, 23, tzinfo=timezone.utc))
    def test_draft_routes_are_versioned_and_barista_only(self, clock):
        def save(role, key, items, version=None):
            payload = dict(requestId=key, draftVersion=version, items=items)
            body = json.dumps(dict(action='saveDraft', payload=payload))
            return self.request('POST', '/api/' + role, role, {'Content-Type': 'application/json'}, body)

        items = [dict(id='406', qty=3)]
        status, body = save('barista', 'new-draft', items)
        self.assertEqual(status, 200)
        draft = json.loads(body)['morningDraft']
        self.assertEqual(draft['forDate'], '2026-07-25')
        self.assertEqual(json.loads(self.get('/api/barista', 'barista')[1])['morningDraft'], draft)
        for role in ('driver', 'manager'):
            self.assertEqual(save(role, 'new-draft', items)[0], 403)
            result = json.loads(self.get('/api/' + role, role)[1])
            self.assertNotIn('morningDraft', result)
            self.assertEqual(result['orders'], [])
        self.assertEqual(save('barista', 'stale-save', [dict(id='406', qty=5)])[0], 409)
        status, body = save('barista', 'clear-draft', [], draft['version'])
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), dict(draftSaved=True, morningDraft=None))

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
