function doOptions() {
  const output = ContentService.createTextOutput("")
    .setMimeType(ContentService.MimeType.JSON);

  return withCors_(output);
}

function jsonResponse(payload) {
  const base = Object.assign({}, payload, {
    version: CONFIG.apiVersion,
    timestamp: new Date().toISOString(),
  });
  const output = ContentService
    .createTextOutput(JSON.stringify(base))
    .setMimeType(ContentService.MimeType.JSON);

  return withCors_(output);
}

function withCors_(output) {
  const cors = CONFIG.cors || {};
  setHeaderSafe_(output, "Access-Control-Allow-Origin", cors.allowOrigin || "*");
  setHeaderSafe_(output, "Access-Control-Allow-Methods", cors.allowMethods || "GET,POST,OPTIONS");
  setHeaderSafe_(output, "Access-Control-Allow-Headers", cors.allowHeaders || "Content-Type, Cache-Control, Pragma");
  setHeaderSafe_(output, "Access-Control-Max-Age", cors.maxAgeSeconds || "3600");
  setHeaderSafe_(output, "Vary", "Origin");
  setHeaderSafe_(output, "Cache-Control", "no-store, max-age=0");
  setHeaderSafe_(output, "Pragma", "no-cache");
  return output;
}

function setHeaderSafe_(output, name, value) {
  if (!output || typeof output.setHeader !== "function") return;
  output.setHeader(name, value);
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

function getCorrelationId_(e, payload) {
  const paramId = e && e.parameter && e.parameter.cid ? String(e.parameter.cid).trim() : "";
  if (paramId) return paramId;
  const bodyId = payload && payload.correlation_id ? String(payload.correlation_id).trim() : "";
  return bodyId;
}

function parseJson_(e) {
  if (!e || !e.postData || !e.postData.contents) {
    throw new Error("Missing JSON body.");
  }

  const contentType = String(e.postData.type || "").toLowerCase();
  if (contentType && !(contentType.includes("application/json") || contentType.includes("text/plain"))) {
    throw new Error(`Unsupported content type: ${e.postData.type}`);
  }

  try {
    return JSON.parse(e.postData.contents);
  } catch (err) {
    throw new Error("Invalid JSON body.");
  }
}

function validateToken_(payload) {
  const auth = CONFIG.auth || {};
  const expected = String(auth.sharedToken || "").trim();
  if (!expected || !auth.requireToken) {
    // Token auth intentionally disabled for "anyone with link" mode.
    return null;
  }
  const provided = payload && payload.token ? String(payload.token) : "";
  if (provided !== expected) {
    return { message: "Invalid token.", code: "INVALID_TOKEN" };
  }
  return null;
}
