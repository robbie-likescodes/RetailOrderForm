// Both deployments share the pilot catalog and one isolated snapshot per shop.
// The cache lives for one request under the project lock. Re-read after writing
// so pilotStorage_ still verifies the inactive slot before publishing it.
function linkStores_(props) {
  let snapshot = props.getProperties();
  const cache = {
    getProperty:key => snapshot[key] ?? null,
    getProperties:() => snapshot,
    setProperties(chunks) {
      // Reserve space for the separate Admin catalog and project settings.
      // Count both slots and any leftover chunks across all shops.
      let size = 0;
      for (const [key,value] of Object.entries({...snapshot,...chunks})) {
        if (key.startsWith(SHARED_KEY_)) size += value.length;
      }
      pilotRequire_(size <= 384000,'Storage is full. Existing orders are safe. Contact the office.',507);
      props.setProperties(chunks,false);
      snapshot = props.getProperties();
    },
    setProperty(key,value) {
      props.setProperty(key,value);
      pilotRequire_(props.getProperty(key) === value,'Save unconfirmed. Please retry.',503);
      snapshot[key] = value;
    }
  };
  return shop => {
    pilotRequire_(PILOT_SHOPS_.includes(shop),'Select a store to continue.',403);
    // Keep the original Lake Otis orders, drafts and receipts in place.
    const prefix = shop === 'Lake Otis' ? SHARED_KEY_ : SHARED_KEY_ + 'shop.' + shop + '.';
    return pilotStorage_(cache,prefix,shop);
  };
}

// Only the driver and manager may read across shops. Exclude drafts, receipts
// and signatures from orders. The manager independently attaches signatures.
function linkOrders_(storeFor,project = state => state.orders) {
  const orders = [], ids = new Set();
  for (const shop of PILOT_SHOPS_) {
    for (const order of project(storeFor(shop).load())) {
      pilotRequire_(!ids.has(order.id),'Duplicate order number. Contact the office.',503);
      ids.add(order.id);
      orders.push(order);
    }
  }
  return orders.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}

function linkRun_(verify,run) {
  try {
    const principal = verify();
    const lock = LockService.getScriptLock();
    pilotRequire_(lock.tryLock(6000),'Another update is saving. Please retry.',503);
    try {
      pilotRequire_(verify() === principal,'Access changed. Reopen your link.',403);
      const props = PropertiesService.getScriptProperties();
      let catalog;
      const getCatalog = () => {
        if (!catalog) {
          const all = adminCatalog_(props,SHARED_TEST_PRODUCTS_,'read',{}).products;
          catalog = {products:all.filter(p=>p.active),unavailable:all.filter(p=>!p.active),staff:[]};
        }
        return catalog;
      };
      const result = run(linkStores_(props),getCatalog,principal);
      return {ok:true,data:result};
    } finally {lock.releaseLock();}
  } catch(e) {return sharedFailure_(e);}
}

function linkPage_(role) {
  const page = HtmlService.createHtmlOutputFromFile('Pilot');
  page.setContent(page.getContent().replace('"__PILOT_VIEW__"',JSON.stringify(role)));
  return page.setTitle('Retail orders | '+role[0].toUpperCase()+role.slice(1))
    .addMetaTag('viewport','width=device-width, initial-scale=1, viewport-fit=cover');
}
