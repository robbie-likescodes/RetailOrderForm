// Fictional history for the offline comparison screen only. The working order
// and driver queue never share this data. Dates are Anchorage calendar labels.
function managerSample(catalog, today) {
  const shops = ['Boniface', 'Camelot', 'Huffman', 'Lake Otis', 'Muldoon'];
  const products = new Map(catalog.products.map(p => [p.id, p]));
  const coverageStart = (Number(today.slice(0, 4)) - 2) + '-01-01';
  const orders = [];
  const dayMs = 86400000;
  const times = [];
  const start = Date.parse(coverageStart) / dayMs;
  // Most comparisons use only snapshots. Build a matching timeline on demand
  // for the orders whose details, shortages or export are actually requested.
  function history(order) {
    const {lines, createdAt, departedAt, completedAt, staff} = order;
    const driver = 'Sample driver';
    const changes = lines.map(({id,name,category,unit,qty}) => ({id,name,category,unit,from:0,to:qty}));
    const events = [{type:'create', actor:staff, at:createdAt, late:false, revision:1, version:1, changes}];
    const stage = (type, at) => events.push({
      type, at, actor:driver, late:false, revision:1, version:events.length + 1, changes:[]
    });
    const count = (type, at, line, to, reason) => events.push({
      type, at, actor:driver, late:false, revision:1, version:events.length + 1, changes:[],
      productId:line.id, name:line.name, from:null, to, reason
    });
    for (const l of lines) count('pick', l.pickedAt, l, l.picked, l.reason);
    stage('depart', departedAt);
    for (const l of lines) count('deliver', l.deliveredAt, l, l.delivered, '');
    stage('finish', completedAt);
    return events;
  }
  // Monday and Thursday runs. Key each basket to its own date and shop so
  // extending the history never rewrites a previous comparison.
  for (let day = Date.parse(today) / dayMs; day >= start; day--) {
    const weekday = (day + 3) % 7;
    if (weekday !== 0 && weekday !== 3) continue;
    const date = new Date(day * dayMs).toISOString().slice(0, 10);
    const month = Number(date.slice(5, 7));
    const warm = month >= 5 && month <= 8;
    for (const [s, shop] of shops.entries()) {
      let seed = day * 31 + s * 127 + 1;
      const roll = n => {
        seed = seed * 16807 % 2147483647;
        return seed % n;
      };
      // Deliberate contrasts for exploration, not store performance estimates.
      const vanilla = [3, 3, 3, 6, 1][s] + roll(2) + (s === 3 && month === 12 ? 2 : 0)
        + (s === 1 && day % 3 === 0 ? 1 : 0) - (s === 0 && day % 4 === 0 ? 1 : 0);
      const seasonal = month >= 11 ? '395' : month >= 9 ? '368' : warm ? '406' : '354';
      const basket = [
        ['376', vanilla], ['343', [3, 3, 3, 6, 1][s] + roll(2)],
        ['348', 1 + roll(2)], ['412', 1 + roll(2)], ['290', roll(2)],
        ['350', roll(3)], ['367', roll(3)], ['295', roll(2)],
        [seasonal, 1 + roll(2)], ['270', warm ? 1 + roll(2) : roll(2)],
        ['1', 25 + roll(8)], ['3', 3 + roll(4)], ['7', (warm ? 9 : 4) + roll(4)],
        ['8', 8 + roll(4)], ['11', roll(3)], ['74', (s === 2 ? 4 : 2) + roll(2)],
        ['73', roll(3)], ['18', (warm ? 3 : 1) + roll(3)], ['64', roll(2)],
        ['40', (warm ? 3 : 6) + roll(3)], ['45', (warm ? 7 : 3) + roll(3)],
        ['425', roll(5) === 0 ? 1 : 0], ['216', roll(3) === 0 ? 1 : 0]
      ];
      const shortage = (day * shops.length + s) % 13 === 0
        ? ['376', '343', '74', '18', '7'][day % 5] : '';
      const stamp = minutes => {
        const offset = s * 12 + minutes;
        if (!times[offset]) times[offset] = new Date((900 + offset) * 60000).toISOString().slice(10);
        return date + times[offset];
      };
      const createdAt = stamp(0), departedAt = stamp(100), completedAt = stamp(155);
      const lines = [];
      for (const [id, qty] of basket) {
        if (!qty || !products.has(id)) continue;
        const {name, category, unit, pack, brand, variant} = products.get(id);
        const short = id === shortage ? 1 : 0;
        const picked = qty - short;
        lines.push({
          id, name, category, unit, pack, brand, variant, qty, previous:0, original:qty,
          addedAt:createdAt, changedAt:createdAt, changedRevision:1, qtyAtDeparture:qty,
          picked, pickedAt:stamp(45 + lines.length), reason:short ? 'Out of stock' : '',
          delivered:picked, deliveredAt:stamp(120 + lines.length), deliveryReason:'',
          lateQty:0, pickShort:short, stockShort:short, deliveryGap:0, finalShort:short, overDelivered:0
        });
      }
      if (!lines.length) continue;
      let events;
      orders.push({
        id:'SAMPLE-' + date + '-' + (s + 1), shop, date, staff:'Sample barista', notes:'',
        createdAt, departedAt, completedAt, updatedAt:completedAt, revision:1,
        ackRevision:1, version:3 + 2 * lines.length, lines,
        get events() { return events || (events = history(this)); }
      });
    }
  }
  return {shops, products:catalog.products, orders, sample:true, coverageStart, coverageEnd:today};
}
