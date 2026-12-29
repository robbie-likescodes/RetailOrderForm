// Workspace version only. Keep the owner and approved manager roster separate
// from the broader company catalog permission.
function managerIdentity_() {
  const email=adminIdentity_();
  if (email === PILOT_OWNER_) return email;
  const account=sharedIdentity_(PropertiesService.getScriptProperties());
  pilotRequire_(account.email===email && account.roles.includes('manager'),
    'Use an approved manager Google account.',403);
  return account.email;
}

function doGet(e) {
  const view=e && e.parameter && e.parameter.view;
  if(view==='admin') {
    try {adminIdentity_();}
    catch (_) {return HtmlService.createHtmlOutput('Use a company Google account to open Admin.');}
    const admin=HtmlService.createHtmlOutputFromFile('Admin');
    if(canReviewOrders_()) admin.setContent(admin.getContent().replace('data-desk="off"','data-desk="on"'));
    return admin.setTitle('Retail Admin')
      .addMetaTag('viewport','width=device-width, initial-scale=1, viewport-fit=cover');
  }
  if(view==='manager'){
    try {managerIdentity_();}
    catch (_) {return HtmlService.createHtmlOutput('Use your approved manager Google account to open this page.');}
    return linkPage_('manager');
  }
  return HtmlService.createHtmlOutput('This link has been retired. Open the new link for your role.');
}

function managerOrders() {
  return linkRun_(managerIdentity_,(storeFor,getCatalog)=>{
    const orders=linkOrders_(storeFor,managerSignedOrders_);
    return {shops:PILOT_SHOPS_,staff:[],products:getCatalog().products,orders};
  });
}

function managerSignedOrders_(state) {
  const signatures=new Map();
  for (const record of state.orderSignatures || []) {
    if(!signatures.has(record.orderId)) signatures.set(record.orderId,[]);
    const {firstName,lastName,signature,revision,at}=record;
    signatures.get(record.orderId).push({firstName,lastName,signature,revision,at});
  }
  return state.orders.map(order=>({...order,signatures:signatures.get(order.id)||[]}));
}

// A company account can still maintain the catalog. Only existing order
// reviewers get the order desk, including its separate, read-only RPC.
function canReviewOrders_() {
  try { return !!managerIdentity_(); } catch (_) { return false; }
}

function adminOrders() {
  return linkRun_(managerIdentity_, storeFor => {
    const orders = linkOrders_(storeFor, state => state.orders.map(order => {
      const {id,shop,date,createdAt,completedAt,departedAt,revision,version} = order;
      const lines = order.lines.filter(l => l.qty || l.delivered || l.picked).map(l => {
        const {id,name,unit,qty,picked,delivered} = l;
        const pack = l.pack || '', brand = l.brand || '';
        const hint = OFFICE_ITEM_HINTS_[id];
        // Hints are optional, immutable snapshots, never accounting authority.
        const itemHint = Array.isArray(hint) && hint[0]===name && hint[1]===unit &&
          hint[2]===pack && hint[3]===brand ? hint[4] : '';
        const reasons = [];
        if (l.pickShort && l.reason) reasons.push(l.reason);
        if (l.lateQty) reasons.push('Added after departure');
        if (l.deliveryGap) reasons.push('Delivery short');
        return {id,name,unit,pack,brand,qty,picked,delivered,itemHint,reason:reasons.join(' · ')};
      });
      return {id,shop,date,createdAt,completedAt,departedAt,revision,version,lines};
    }));
    return {shops:PILOT_SHOPS_,orders};
  });
}
