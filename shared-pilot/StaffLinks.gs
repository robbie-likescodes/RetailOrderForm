// Staff version only. A view name controls layout, never permission. A
// different 256-bit link authorizes each role. Only digests are deployed.
function doGet(e) {
  const role = e && e.parameter && e.parameter.view;
  if (role !== 'barista' && role !== 'driver')
    return HtmlService.createHtmlOutput('Open the full pilot link for your role.');
  return linkPage_(role);
}

function staffLink(role,token,action,payload,selectedShop) {
  function verify() {
    const message='Open the full link for your role. Ask the office for a new link if needed.';
    pilotRequire_(role === 'barista' || role === 'driver',message,403);
    pilotRequire_(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token),message,403);
    const digest=Utilities.base64EncodeWebSafe(Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8)).replace(/=+$/, '');
    const expected=STAFF_DIGESTS_[role];
    pilotRequire_(typeof expected === 'string' && expected.length === 43 && digest.length===43,message,403);
    let mismatch=0;
    for(let i=0;i<43;i++) mismatch |= digest.charCodeAt(i)^expected.charCodeAt(i);
    pilotRequire_(!mismatch,message,403);
    return role;
  }
  return linkRun_(verify,(storeFor,getCatalog,approvedRole) => {
    if (approvedRole === 'barista') {
      return staffOrders_(storeFor(selectedShop),getCatalog,approvedRole,action,payload);
    }
    // Route driver updates by the actual saved order, never a shop supplied
    // by the device. The per-shop core still verifies version and payload.
    pilotRequire_((selectedShop === undefined || selectedShop === '') &&
      ['read','ack','pick','depart','deliver','finish'].includes(action),
      'Use the Driver link for picking and delivery only.',403);
    pilotRequire_(payload && typeof payload === 'object' && !Array.isArray(payload) &&
      !('shop' in payload) && JSON.stringify(payload).length <= 25000,'Invalid driver request.',400);
    const orders = linkOrders_(storeFor);
    if (action === 'read') return {shops:PILOT_SHOPS_,orders,products:[],staff:[]};
    const order = orders.find(o=>o.id === payload.orderId);
    pilotRequire_(order,'Order unavailable.',404);
    return staffOrders_(storeFor(order.shop),getCatalog,approvedRole,action,payload);
  });
}
