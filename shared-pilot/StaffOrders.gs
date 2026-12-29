// Private helper. The caller verifies the role link, then holds the script lock
// through this entire operation. Signatures stay outside shared order objects.
function staffOrders_(storage, getCatalog, role, action, payload, clock = () => new Date()) {
  const barista = role === 'barista';
  pilotRequire_(barista || role === 'driver', 'Staff link required.', 403);
  pilotRequire_(payload && typeof payload === 'object' && !Array.isArray(payload) &&
    JSON.stringify(payload).length <= 25000, 'Invalid request or size.', 400);
  const checking = action === 'checkSubmission';
  const signed = action === 'create' || action === 'correct';
  pilotRequire_(barista || !(checking || signed), 'Barista link required.', 403);
  const requestId = payload.requestId;
  if (action !== 'read') {
    pilotRequire_(typeof requestId === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(requestId),
      'Missing request identifier.', 400);
  }

  const link = {email:'link:' + role, name:barista ? 'Barista link' : 'Driver link'};
  let catalog;
  function products() {
    if (!catalog) {
      const listing = getCatalog();
      const allowed = p => !('shops' in p) || (Array.isArray(p.shops) && p.shops.includes(storage.shop));
      catalog = {products:listing.products.filter(p => p.active !== false && allowed(p)),
        unavailable:(listing.unavailable || []).filter(allowed), staff:[]};
    }
    return catalog;
  }
  if (!signed && !checking) {
    // The core also validates draft quantities against the shop's products.
    // Its placeholder staff label is never persisted on a draft.
    const readCatalog = () => action === 'saveDraft' ? {...products(),staff:[link.name]} : products();
    const result = pilotProcess_(storage,readCatalog,role,action,payload,link,clock);
    if (barista && action === 'read') result.unavailable = products().unavailable;
    return result;
  }

  function namePart(value, field) {
    const message = 'Enter a valid ' + field + ' name, up to 50 characters.';
    pilotRequire_(typeof value === 'string' && !/[\p{Cc}\p{Cf}]/u.test(value), message, 400);
    const text = value.normalize('NFC').trim().replace(/\s+/g,' ');
    pilotRequire_(Array.from(text).length <= 50 && /\p{L}/u.test(text) &&
      /^[\p{L}\p{M} .‘’'ʼ‐‑-]+$/u.test(text), message, 400);
    return text;
  }
  function signaturePoints(strokes) {
    const message = 'Draw your signature before submitting.';
    const check = ok => pilotRequire_(ok, message, 400);
    check(Array.isArray(strokes) && strokes.length > 0 && strokes.length <= 24);
    let count = 0, drawn = false;
    for (const stroke of strokes) {
      check(Array.isArray(stroke) && stroke.length && (count += stroke.length) <= 400);
      let left = 600, top = 180, right = 0, bottom = 0;
      for (const point of stroke) {
        check(Array.isArray(point) && point.length === 2);
        const [x,y] = point;
        check(Number.isInteger(x) && x >= 0 && x <= 600 && Number.isInteger(y) && y >= 0 && y <= 180);
        left = Math.min(left,x); right = Math.max(right,x);
        top = Math.min(top,y); bottom = Math.max(bottom,y);
      }
      if (stroke.length >= 3 && right - left + bottom - top >= 12) drawn = true;
    }
    check(drawn);
    return strokes;
  }

  let firstName, lastName, signature, fingerprint, orderFields;
  if (checking) {
    pilotRequire_(Object.keys(payload).length === 1, 'Check a single submission.', 400);
  } else {
    pilotRequire_(!('staff' in payload), 'Enter first and last name instead.', 400);
    firstName = namePart(payload.firstName, 'first');
    lastName = namePart(payload.lastName, 'last');
    signature = signaturePoints(payload.signature);
    orderFields = {...payload};
    delete orderFields.firstName;
    delete orderFields.lastName;
    delete orderFields.signature;
    // A compact fingerprint lets us compare retries without keeping a second
    // drawing or leaving identifying fields on a late submission's draft.
    fingerprint = Utilities.base64EncodeWebSafe(Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      pilotSignature_([role,action,firstName,lastName,signature,orderFields]), Utilities.Charset.UTF_8));
  }

  const state = storage.load();
  const previous = state.receipts.find(r => r.request === requestId);
  const latestDraft = state.draftReceipt && state.draftReceipt.request === requestId;
  if (checking || previous || latestDraft) {
    pilotRequire_(previous || latestDraft, 'No submission found. Review and sign again.', 404);
    pilotRequire_(previous && previous.submission === 'barista' &&
      (checking || previous.signature === fingerprint), 'This request was used for another action. Refresh and review.');
    if (previous.draft) {
      pilotRequire_(latestDraft && state.morningDraft && state.morningDraft.version === requestId,
        'The morning draft changed. Refresh and review it.');
      return {draftSaved:true,morningDraft:state.morningDraft};
    }
    const existing = state.orders.find(o => o.id === previous.id);
    pilotRequire_(existing, 'Review stored receipt.', 503);
    return existing;
  }

  // Stage the transition in memory. Publish the receipt, order and signature
  // in one verified snapshot so an interrupted save cannot split them.
  const staff = firstName + ' ' + lastName;
  let staged;
  const result = pilotProcess_({shop:storage.shop,load:()=>state,save:value=>{staged=value;}},
    () => ({...products(),staff:[staff]}),role,action,{...orderFields,staff},link,clock);
  const receipt = staged && staged.receipts.find(r => r.request === requestId);
  pilotRequire_(receipt, 'Submission was not confirmed. Retry.', 503);
  receipt.submission = 'barista';
  receipt.signature = fingerprint;
  if (result.draftSaved) {
    staged.draftReceipt.signature = fingerprint;
  } else {
    const event = result.events[result.events.length-1];
    // The role link was verified. The signer supplied the name.
    event.actor = staff;
    if (!staged.orderSignatures) staged.orderSignatures = [];
    staged.orderSignatures.push({requestId,orderId:result.id,revision:result.revision,
      firstName,lastName,signature,at:event.at});
  }
  storage.save(staged);
  return result;
}
