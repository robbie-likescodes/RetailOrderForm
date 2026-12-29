// Standalone Lake Otis rehearsal. Do not install alongside the original handlers.
// No spreadsheet, mail, network, or production integrations. All accounts are
// explicitly authorized in this project's private Script Properties.
const SHARED_KEY_ = 'lake.shared.v1.';
const SHARED_ROLES_ = ['barista', 'driver', 'manager'];

function sharedIdentity_(props) {
  const user = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  pilotRequire_(user && /^[^@\s]+@[^@\s]+$/.test(user), 'Sign in with your approved Google account.', 403);
  const list = JSON.parse(props.getProperty('lake.staff.v1') || '[]');
  pilotRequire_(Array.isArray(list) && list.length <= 20, 'Review test access settings.', 403);
  const labels = new Set(), accounts = new Set();
  for (const entry of list) {
    pilotRequire_(entry && typeof entry.email === 'string' &&
      entry.email === entry.email.trim().toLowerCase() && /^[^@\s]+@[^@\s]+$/.test(entry.email) &&
      typeof entry.name === 'string' && entry.name.trim() === entry.name && /^[\p{L}\p{N} ._'-]{1,60}$/u.test(entry.name) &&
      Array.isArray(entry.roles) && entry.roles.length > 0 &&
      new Set(entry.roles).size === entry.roles.length && entry.roles.every(r => SHARED_ROLES_.includes(r)),
      'Review test access settings.', 403);
    pilotRequire_(!accounts.has(entry.email) && !labels.has(entry.name.toLowerCase()), 'Review duplicate test staff.', 403);
    accounts.add(entry.email);
    labels.add(entry.name.toLowerCase());
  }
  const entry = list.find(e => e.email === user);
  pilotRequire_(entry, 'This Google account is not approved for the Lake Otis test.', 403);
  return {email:user, name:entry.name, roles:entry.roles};
}

function sharedFailure_(err) {
  const status = [400,403,404,409,503,507].includes(err.status) ? err.status : 500;
  return {ok:false,status,error:status === 500 ? 'Test service could not confirm the request. Try again.' : err.message};
}

function doGet() {
  // The static HTML shell contains no private values or orders. Every call to
  // sharedSession and sharedPilot checks the signed-in account independently.
  return HtmlService.createHtmlOutputFromFile('Pilot').setTitle('Lake Otis | Test only')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function sharedSession() {
  try {
    const identity = sharedIdentity_(PropertiesService.getScriptProperties());
    const key = Utilities.base64EncodeWebSafe(Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256, identity.email, Utilities.Charset.UTF_8)).replace(/=+$/, '');
    return {ok:true,data:{name:identity.name,roles:identity.roles,key}};
  } catch(err) { return sharedFailure_(err); }
}

function sharedPilot(role, action, payload) {
  try {
    const props = PropertiesService.getScriptProperties();
    const identity = sharedIdentity_(props);
    pilotRequire_(identity.roles.includes(role), 'Your test account cannot use this role.', 403);
    pilotRequire_(payload && typeof payload === 'object' && !Array.isArray(payload),
      'Invalid test request.', 400);
    const lock = LockService.getScriptLock();
    pilotRequire_(lock.tryLock(6000), 'Test service is busy. Retry the same request.', 503);
    try {
      // Check grants again after waiting for a lock. Never accept the client
      // name, shop, role selector, or a Google UI session as proof of access.
      const current = sharedIdentity_(props);
      pilotRequire_(current.email === identity.email && current.roles.includes(role),
        'Test access changed. Reopen the app.', 403);
      if (action === 'create' || action === 'correct') {
        pilotRequire_(payload.staff === current.name, 'Select your approved test name.', 403);
      }
      const getCatalog = () => ({products:SHARED_TEST_PRODUCTS_,staff:[current.name]});
      const result = pilotProcess_(pilotStorage_(props, SHARED_KEY_), getCatalog, role, action, payload, current);
      return {ok:true,data:result};
    } finally { lock.releaseLock(); }
  } catch(err) { return sharedFailure_(err); }
}
