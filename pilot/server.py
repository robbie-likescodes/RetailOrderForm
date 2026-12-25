"""Run python3 pilot/server.py and open the temporary role links on this computer."""

import argparse
import json
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from orders import ACTIONS, Problem, Store, check

PILOT = Path(__file__).resolve().parent
ROOT = PILOT.parent
DATABASE = PILOT / 'pilot.sqlite'

# Exact paths only. No fallback to root assets, the catalog file, or local storage.
PAGES = {
    f'/{role}{suffix}': ROOT / role / 'index.html'
    for role in ('barista', 'driver', 'manager')
    for suffix in ('', '/', '/index.html')
}
ASSETS = {
    f'/{name}': ROOT / name
    for name in (
        'shared/api.js', 'shared/branding.css',
        'barista/app.js', 'barista/styles.css',
        'driver/app.js', 'driver/styles.css',
        'manager/app.js', 'manager/styles.css',
    )
}
ENDPOINTS = {f'/api/{role}': role for role in ACTIONS}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # The pilot handles fictional orders without keeping access logs.
        pass

    def respond(self, status, body, kind='application/json'):
        if kind == 'application/json':
            body = json.dumps(body, ensure_ascii=False)
        if isinstance(body, str):
            body = body.encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', kind + '; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header(
            'Content-Security-Policy',
            "default-src 'self'; style-src 'self' 'unsafe-inline'; "
            "base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        host = f'127.0.0.1:{self.server.server_port}'
        check(self.headers.get_all('Host') == [host],
              'Use the local link printed in the terminal.', 403)
        path = urlsplit(self.path).path
        if self.command == 'GET':
            if path in PAGES:
                html = PAGES[path].read_text(encoding='utf-8')
                # Only this loopback server activates the checked-in page.
                html = html.replace('data-pilot="static"', 'data-pilot="local"', 1)
                return self.respond(200, html, 'text/html')
            if path in ASSETS:
                file = ASSETS[path]
                kind = 'text/css' if file.suffix == '.css' else 'text/javascript'
                return self.respond(200, file.read_bytes(), kind)

        role = ENDPOINTS.get(path)
        check(role, 'Open a role link from the local server.', 404)
        # Same-origin GETs and non-browser clients can omit these headers.
        # If supplied, each must identify this exact origin, including the port.
        check(self.headers.get_all('Origin', []) in ([], ['http://' + host]) and
              self.headers.get_all('Sec-Fetch-Site', []) in ([], ['same-origin']),
              'Use the local role page for this request.', 403)
        supplied = self.headers.get('Authorization', '').encode()
        expected = ('Bearer ' + self.server.keys[role]).encode()
        check(len(self.headers.get_all('Authorization', [])) == 1 and secrets.compare_digest(supplied, expected),
              'Open the current role link from the test server.', 403)
        if self.command == 'GET':
            return self.respond(200, self.server.store.read(role))

        check(len(self.headers.get_all('Content-Type', [])) == 1 and
              self.headers.get_content_type() == 'application/json',
              'Send an application/json request.', 415)
        length = int(self.headers.get('Content-Length', '0'))
        check(0 < length <= 100_000, 'Invalid submission length.')
        raw = json.loads(self.rfile.read(length))
        check(isinstance(raw, dict), 'Invalid payload.')
        order = self.server.store.write(role, raw.get('action'), raw.get('payload'))
        self.respond(200, order)

    def do_GET(self):
        try:
            self.handle_request()
        except Problem as exc:
            self.respond(exc.status, {'error': str(exc)})
        except (ValueError, TypeError):
            self.respond(400, {'error': 'Invalid data. Review the entries.'})
        except ConnectionError:
            pass
        except Exception:
            self.respond(500, {'error': 'Save or refresh unconfirmed. Check local storage and catalog.'})

    do_POST = do_GET


def make_server(port=4318, db=DATABASE):
    store = Store(db, PILOT / 'catalog.json')
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.store = store
    server.keys = {role: secrets.token_urlsafe(32) for role in ACTIONS}
    return server


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4318)
    parser.add_argument('--db', type=Path, default=DATABASE)
    args = parser.parse_args()
    with make_server(args.port, args.db) as srv:
        print('Local trial only. Use fictional orders. Keep the links private. Press Ctrl+C to stop.')
        for role, key in srv.keys.items():
            print(f'{role.title():8} http://127.0.0.1:{srv.server_port}/{role}#{key}', flush=True)
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            pass
