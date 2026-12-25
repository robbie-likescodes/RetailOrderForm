// Trust only the active Google identity. A deployment owner, URL parameter,
// role link, or display name cannot stand in for a missing identity.
function isOwner_() {
  try {
    const owner = CONFIG.ownerEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(owner) || owner.startsWith("__")) return false;
    const active = Session.getActiveUser().getEmail();
    return typeof active === "string" && active.trim().toLowerCase() === owner;
  } catch (_) {
    return false;
  }
}

function denied_(requestId) {
  return jsonResponse(buildError_("Access denied.", "FORBIDDEN", null, requestId));
}

// Reject all browser simple-request media types, including the old public
// client's text/plain body. No custom CORS or JSONP support.
function validWriteRequest_(e) {
  const type = e?.postData?.type;
  return typeof type === "string" &&
    /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type.trim());
}

function jsonResponse(payload) {
  const result = Object.assign({}, payload, {
    version: CONFIG.apiVersion,
    timestamp: new Date().toISOString(),
  });
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function buildError_(message, code, details, requestId) {
  const payload = {
    ok: false,
    error: message,
    error_code: code || "UNKNOWN_ERROR",
    updated_at: new Date().toISOString(),
  };

  if (requestId) payload.request_id = requestId;
  if (details) payload.details = details;

  return payload;
}

function buildSuccess_(data, requestId) {
  const payload = Object.assign({}, data, {
    ok: true,
    updated_at: new Date().toISOString(),
  });
  if (requestId) payload.request_id = requestId;
  return payload;
}

function getAction_(e) {
  if (e && e.parameter && e.parameter.action) return String(e.parameter.action).trim();
  return "";
}

function parseJson_(e) {
  return JSON.parse(e.postData.contents);
}
