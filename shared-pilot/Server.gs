// Standalone Lake Otis rehearsal. Do not install alongside the original handlers.
// No spreadsheet, mail, network, or production integrations. Order roles use
// a private roster. Catalog access is a separate Workspace domain decision.
const SHARED_KEY_ = 'lake.shared.v1.';
const SHARED_ROLES_ = ['barista', 'driver', 'manager'];

function sharedIdentity_(props) {
  const user = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  pilotRequire_(user && /^[^@\s]+@[^@\s]+$/.test(user), 'Sign in with your approved Google account.', 403);
  const list = JSON.parse(props.getProperty('lake.staff.v1') || '[]');
  pilotRequire_(Array.isArray(list) && list.length <= 20, 'Review account access settings.', 403);
  const labels = new Set(), accounts = new Set();
  for (const entry of list) {
    pilotRequire_(entry && typeof entry.email === 'string' &&
      entry.email === entry.email.trim().toLowerCase() && /^[^@\s]+@[^@\s]+$/.test(entry.email) &&
      typeof entry.name === 'string' && entry.name.trim() === entry.name && /^[\p{L}\p{N} ._'-]{1,60}$/u.test(entry.name) &&
      Array.isArray(entry.roles) && entry.roles.length > 0 &&
      new Set(entry.roles).size === entry.roles.length && entry.roles.every(r => SHARED_ROLES_.includes(r)),
      'Review account access settings.', 403);
    pilotRequire_(!accounts.has(entry.email) && !labels.has(entry.name.toLowerCase()), 'Review duplicate staff entries.', 403);
    accounts.add(entry.email);
    labels.add(entry.name.toLowerCase());
  }
  const entry = list.find(e => e.email === user);
  pilotRequire_(entry, 'This Google account does not have access.', 403);
  return {email:user, name:entry.name, roles:entry.roles};
}

function sharedFailure_(err) {
  const status = [400,403,404,409,503,507].includes(err.status) ? err.status : 500;
  return {ok:false,status,error:status === 500 ? 'Could not confirm the request. Please try again.' : err.message};
}

function adminIdentity_() {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  const parts = /^([^@\s]+)@([^@\s]+)$/.exec(email);
  pilotRequire_(ADMIN_DOMAIN_ && parts && parts[2] === ADMIN_DOMAIN_,
    'Sign in with your company Google account to manage products.',403);
  return email;
}

function sharedAdmin(action,payload) {
  try {
    const editor = adminIdentity_();
    const lock = LockService.getScriptLock();
    pilotRequire_(lock.tryLock(6000),'Another update is saving. Please retry.',503);
    try {
      pilotRequire_(editor === adminIdentity_(),'Account changed. Reopen Admin.',403);
      const data = adminCatalog_(PropertiesService.getScriptProperties(), SHARED_TEST_PRODUCTS_, action, payload);
      if (typeof PILOT_SHOPS_ !== 'undefined') data.shops = PILOT_SHOPS_;
      return {ok:true,data};
    } finally { lock.releaseLock(); }
  } catch(err) {
    const failure = sharedFailure_(err);
    if (failure.status === 409 && err.matchId) failure.matchId = err.matchId;
    return failure;
  }
}

function doGet(e) {
  const view = e && e.parameter && e.parameter.view;
  if (view === 'admin') {
    try { adminIdentity_(); }
    catch (_) { return HtmlService.createHtmlOutput('Sign in with your company Google account to manage products.'); }
    return HtmlService.createHtmlOutputFromFile('Admin').setTitle('Products | Lake Otis Admin')
      .addMetaTag('viewport','width=device-width, initial-scale=1, viewport-fit=cover');
  }
  // The static HTML shell contains no private values or orders. Every call to
  // sharedSession and sharedPilot checks the signed-in account independently.
  const page = HtmlService.createHtmlOutputFromFile('Pilot');
  if (view === 'barista') page.setContent(page.getContent().replace('const directBarista = false;', 'const directBarista = true;'));
  return page.setTitle('Lake Otis | Test only')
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
      let catalog;
      const getCatalog = () => {
        if (!catalog) {
          const all = ADMIN_DOMAIN_ ? adminCatalog_(props, SHARED_TEST_PRODUCTS_, 'read', {}).products : SHARED_TEST_PRODUCTS_;
          catalog = {products:all.filter(p=>p.active !== false),unavailable:all.filter(p=>p.active === false),staff:[current.name]};
        }
        return catalog;
      };
      const result = pilotProcess_(pilotStorage_(props, SHARED_KEY_), getCatalog, role, action, payload, current);
      if (role === 'barista' && action === 'read') result.unavailable = getCatalog().unavailable;
      return {ok:true,data:result};
    } finally { lock.releaseLock(); }
  } catch(err) { return sharedFailure_(err); }
}
