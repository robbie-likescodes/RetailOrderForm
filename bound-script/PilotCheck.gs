// Run from the bound editor. Use a fresh scratch namespace and only the two
// live catalog tabs. Remove every scratch key from this run in the finally block.
function runLakeOtisRehearsal() {
  const book = pilotBook_();
  const viewers = book.getViewers();
  const other = viewers.filter(v => v.getEmail().toLowerCase() !== CONFIG.ownerEmail.toLowerCase());
  console.log('Viewer/commenter entries: ' + viewers.length + '. Non-owner or unidentified: ' + other.length + '.');
  const catalog = pilotCatalog_(book);
  const rows = [
    ['18', 'Lotus', 'Red', 2],
    ['140', 'Food Coloring', 'Food Coloring - Red', 3],
    ['295', 'Syrups', 'Monin Glass: Apple', 1],
    ['7', 'Dairy', 'Ice', 6],
    ['8', 'Coffee', '5# Denali Roast', 2],
    ['425', 'Popping Pearls', 'Green Apple Popping Pearls', 2]
  ];
  for (const [id,category,name] of rows) {
    const product = catalog.products.find(p => p.id === id);
    pilotRequire_(product && product.name === name && product.category === category,
      'Check the test product at ID ' + id);
  }
  pilotRequire_(!catalog.products.some(p => p.id === '317'), 'Check the duplicate Apple line.');
  const props = PropertiesService.getUserProperties();
  const prefix = 'lake.check.' + Utilities.getUuid() + '.';
  // Use a fixed morning in this isolated exercise so it can run at any time.
  const morning = () => new Date('2026-12-28T15:00:00Z');
  const run = (role, action = 'read', p = {}) =>
    pilotProcess_(pilotStorage_(props, prefix), () => catalog, role, action, p, undefined, morning);
  try {
    const create = {requestId:Utilities.getUuid(), staff:'Test Barista',
      date: '2026-12-28',
      items: rows.map(([id,,,qty]) => ({id,qty}))};
    const order = run('barista','create',create);
    const retry = run('barista','create',create);
    const list = run('driver').orders;
    pilotRequire_(list.length === 1 && retry.id === order.id && list[0].id === order.id &&
      list[0].lines.length === 6 && list[0].version === 1 &&
      rows.every(([id,,,qty]) => list[0].lines.some(l => l.id === id && l.qty === qty)),
      'Review test order or retry.');
    let current = list[0];
    function update(action, fields = {}) {
      current = run(action === 'correct' ? 'barista' : 'driver', action,
        {orderId:order.id, version:current.version, requestId:Utilities.getUuid(), ...fields});
    }
    update('pick',{productId:'7',qty:4,reason:'Out of stock'});
    const ice = run('manager').orders[0].lines.find(l => l.id === '7');
    pilotRequire_(ice.qty === 6 && ice.picked === 4 && ice.stockShort === 2 &&
      ice.delivered === null && ice.finalShort === null, 'Review the partial pull.');
    console.log('One test order after retry. Six separate lines. Ice: 6 requested, 4 picked, 2 short.');
    const stale = current.version;
    update('correct',{staff:'Shift Lead', items:[{id:'7',qty:4}]});
    let refused = false;
    try {
      run('driver','pick',{orderId:order.id, version:stale, requestId:Utilities.getUuid(),productId:'7',qty:6});
    } catch (e) { refused = e.status === 409; }
    pilotRequire_(refused, 'An outdated pick was accepted.');
    update('ack');
    for (const line of current.lines) {
      if (line.id !== '7') update('pick',{productId:line.id,qty:line.qty});
    }
    update('depart');
    for (const line of current.lines) update('deliver',{productId:line.id,qty:line.picked});
    update('finish');
    const final = run('manager').orders[0];
    const change = final.events[2].changes[0];
    pilotRequire_(final.completedAt && final.id === order.id && final.revision === 2 &&
      final.ackRevision === 2 && final.events.length === 17 && change.id === '7' &&
      change.from === 6 && change.to === 4 &&
      final.lines.every(l => l.delivered === l.qty && l.finalShort === 0 && l.stockShort === 0) &&
      final.lines.some(l => l.id === '7' && l.original === 6 && l.delivered === 4),
      'Review the correction history and delivery.');
  } finally {
    props.getKeys().filter(k => k.startsWith(prefix)).forEach(k => props.deleteProperty(k));
    pilotRequire_(!props.getKeys().some(k => k.startsWith(prefix)), 'Review temporary test storage.');
  }
  const result = 'PASS Lake Otis | ' + catalog.products.length + ' products | ' + catalog.categories +
    ' categories | stale pick rejected | 6 corrected to 4 | 4 delivered | 0 short | scratch data cleared';
  console.log(result);
  return result;
}
