"use strict";
/* POST /api/validate-code — validates a CAPM unlock code server-side.
   Codes live ONLY in Function app settings (UNLOCK_CODE_PACK1/2/3/BUNDLE).
   This endpoint never returns a code value; it only answers which packs a
   submitted code unlocks. Unknown codes, missing configuration, and bad
   input all fail closed (valid:false, nothing unlocked). */
const crypto = require("crypto");

const PACKS_BY_ENV = {
  UNLOCK_CODE_PACK1: ["pack1"],
  UNLOCK_CODE_PACK2: ["pack2"],
  UNLOCK_CODE_PACK3: ["pack3"],
  UNLOCK_CODE_BUNDLE: ["pack1", "pack2", "pack3"]
};

function safeEqual(a, b) {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

module.exports = async function (context, req) {
  if (req.method !== "POST") {
    context.res = { status: 405, headers: { "Content-Type": "application/json" }, body: { valid: false, error: "method_not_allowed" } };
    return;
  }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const raw = typeof body.code === "string" ? body.code : "";
  const code = raw.trim().toUpperCase();
  if (!code || code.length > 64) {
    context.res = { status: 400, headers: { "Content-Type": "application/json" }, body: { valid: false, error: "missing_code" } };
    return;
  }
  for (const envName of Object.keys(PACKS_BY_ENV)) {
    const expected = (process.env[envName] || "").trim().toUpperCase();
    if (expected && safeEqual(code, expected)) {
      context.res = { status: 200, headers: { "Content-Type": "application/json" }, body: { valid: true, packs: PACKS_BY_ENV[envName] } };
      return;
    }
  }
  context.res = { status: 200, headers: { "Content-Type": "application/json" }, body: { valid: false, packs: [] } };
};
