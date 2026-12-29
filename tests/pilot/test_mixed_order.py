"""Lake Otis acceptance case through real HTTP with a temporary SQLite store."""
import json
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'pilot'))
from server import make_server

MORNING = datetime(2026, 12, 28, 15, 30, tzinfo=timezone.utc)

ITEMS = {
    '18': ('Red Lotus', 'Lotus', 2),
    '140': ('Food Coloring Red', 'Food Coloring', 3),
    '295': ('Monin Glass Apple', 'Syrups', 1),
    '7': ('Ice', 'Dairy', 6),
    '8': ('Denali', 'Coffee', 2),
    '425': ('Green Apple Popping Pearls', 'Popping Pearls', 2),
}


class MixedOrder(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock = patch('orders.now', return_value=MORNING)
        self.clock = clock.start()
        self.addCleanup(clock.stop)
        self.server = make_server(0, Path(tmp.name) / 'mixed.sqlite')
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def api(self, role, action=None, status=200, **fields):
        # No connection or client cache is shared between requests.
        conn = HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        headers = {'Authorization': 'Bearer ' + self.server.keys[role]}
        body = None
        if action:
            fields.setdefault('requestId', str(uuid4()))
            headers['Content-Type'] = 'application/json'
            body = json.dumps({'action': action, 'payload': fields})
        try:
            conn.request('POST' if action else 'GET', '/api/' + role, body, headers)
            response = conn.getresponse()
            reply = json.loads(response.read())
            self.assertEqual(response.status, status, reply.get('error'))
            return reply
        finally:
            conn.close()

    def test_replay_pick_correct_deliver(self):
        order = dict(requestId=str(uuid4()), staff='Test Barista',
                     items=[{'id': key, 'qty': qty} for key, (_, _, qty) in ITEMS.items()])
        receipt = self.api('barista', 'create', **order)
        self.assertEqual(receipt['date'], '2026-12-28')
        order_id = receipt['id']
        self.clock.return_value = datetime(2026, 12, 29, tzinfo=timezone.utc)  # 3 PM Dec 28 in Anchorage
        late = dict(order, requestId=str(uuid4()))
        saved = self.api('barista', 'create', **late)
        self.assertTrue(saved['draftSaved'])
        draft = saved['morningDraft']
        self.assertEqual(draft['forDate'], '2026-12-29')
        self.assertEqual(self.api('barista')['morningDraft'], draft)
        self.assertEqual(receipt, self.api('barista', 'create', **order))
        driver, = self.api('driver')['orders']
        self.assertEqual(driver['id'], order_id)
        self.assertEqual(len(driver['lines']), 6)
        self.assertEqual({l['id']: (l['category'], l['qty']) for l in driver['lines']},
                         {k: (category, n) for k, (_, category, n) in ITEMS.items()})
        self.api('driver', 'pick', orderId=order_id, version=driver['version'],
                 productId='7', qty=4, reason='Out of stock')
        first, = self.api('manager')['orders']
        ice = next(l for l in first['lines'] if l['id'] == '7')
        self.assertEqual((ice['qty'], ice['picked'], ice['pickShort'], ice['stockShort']), (6, 4, 2, 2))
        self.assertIsNone(ice['delivered'])
        self.assertIsNone(ice['finalShort'])

        second, = self.api('barista')['orders']
        current = self.api('barista', 'correct', staff='Shift Lead', orderId=order_id,
                           version=second['version'], items=[{'id': '7', 'qty': 4}])
        self.api('driver', 'pick', orderId=order_id, version=first['version'],
                 productId='7', qty=6, status=409)
        driver, = self.api('driver')['orders']
        self.assertEqual(driver, current)
        change, = driver['events'][-1]['changes']
        self.assertEqual((change['id'], change['from'], change['to']), ('7', 6, 4))
        current = self.api('driver', 'ack', orderId=order_id, version=driver['version'])
        for key, (_, _, n) in ITEMS.items():
            if key != '7':
                current = self.api('driver', 'pick', orderId=order_id, version=current['version'],
                                   productId=key, qty=n)
        current = self.api('driver', 'depart', orderId=order_id, version=current['version'])
        for key, (_, _, n) in ITEMS.items():
            current = self.api('driver', 'deliver', orderId=order_id, version=current['version'],
                               productId=key, qty=4 if key == '7' else n)
        self.api('driver', 'finish', orderId=order_id, version=current['version'])
        final, = self.api('manager')['orders']
        self.assertEqual(final['id'], order_id)
        self.assertTrue(final['completedAt'])
        self.assertEqual((final['revision'], final['ackRevision']), (2, 2))
        self.assertEqual([e['type'] for e in final['events']],
                         ['create', 'pick', 'correct', 'ack'] + ['pick'] * 5 +
                         ['depart'] + ['deliver'] * 6 + ['finish'])
        for line in final['lines']:
            original = ITEMS[line['id']][2]
            total = 4 if line['id'] == '7' else original
            self.assertEqual(line['original'], original)
            self.assertEqual((line['qty'], line['picked'], line['delivered']), (total,) * 3)
            self.assertEqual((line['stockShort'], line['finalShort'], line['deliveryGap']), (0, 0, 0))

        # The next shift gets the saved quantities. A retry of yesterday's
        # delayed request must never turn into an automatic morning order.
        self.clock.return_value = MORNING.replace(day=29)
        self.assertEqual(self.api('barista', 'create', **late), saved)
        self.assertEqual(self.api('driver')['orders'], [final])
        morning = self.api('barista')
        self.assertFalse(morning['orderingClosed'])
        self.assertEqual(morning['morningDraft'], draft)
        self.assertEqual([{k: item[k] for k in ('id', 'qty')} for item in draft['items']], order['items'])
        confirm = dict(order, staff='Shift Lead', requestId=str(uuid4()), draftVersion=draft['version'])
        submitted = self.api('barista', 'create', **confirm)
        self.assertEqual(submitted['date'], '2026-12-29')
        self.assertEqual(submitted['staff'], 'Shift Lead')
        self.assertIsNone(self.api('barista')['morningDraft'])
        self.api('barista', 'create', status=409, **late)
        self.assertEqual(self.api('driver')['orders'], [submitted, final])


if __name__ == '__main__':
    unittest.main()
