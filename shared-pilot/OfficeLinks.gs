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
    return HtmlService.createHtmlOutputFromFile('Admin').setTitle('Products | Retail Admin')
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
