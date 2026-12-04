"use strict";
/* GET /api/order-code?pack=<pack1|pack2|pack3|bundle>&orderId=<square order id>
   Verifies a Square order server-side (Square Orders API) and, only for a
   completed payment matching the requested pack, returns that pack's unlock
   code. Square appends orderId (plus transactionId/checkoutId) to the
   redirect URL after a Checkout-API payment completes, so thanks.html can
   hand this endpoint the orderId it arrived with.
   Requires SQUARE_ACCESS_TOKEN in app settings; without it the endpoint
   answers 503 and the buyer falls back to manual fulfillment (receipt /
   contact with order number). The code is returned only to a buyer whose
   payment just verified — it is never embedded in any shipped file. */
const PACKS = {
  pack1:  { env: "UNLOCK_CODE_PACK1",  amountCents: 299, label: "Pack 1 — Foundations" },
  pack2:  { env: "UNLOCK_CODE_PACK2",  amountCents: 299, label: "Pack 2 — Planning & Control" },
  pack3:  { env: "UNLOCK_CODE_PACK3",  amountCents: 299, label: "Pack 3 — People & Risk" },
  bundle: { env: "UNLOCK_CODE_BUNDLE", amountCents: 499, label: "All 3 Packs — Bundle" }
};

const SQUARE_API_VERSION = "2024-12-18";
const MAX_ORDER_AGE_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

function json(status, body) {
  return { status, headers: { "Content-Type": "application/json" }, body };
}

module.exports = async function (context, req) {
  const q = req.query || {};
  const packId = typeof q.pack === "string" ? q.pack.trim().toLowerCase() : "";
  const orderId = typeof q.orderId === "string" ? q.orderId.trim() : "";
  const pack = PACKS[packId];
  if (!pack || !orderId || orderId.length > 128) {
    context.res = json(400, { verified: false, error: "bad_request" });
    return;
  }
  const token = (process.env.SQUARE_ACCESS_TOKEN || "").trim();
  if (!token) {
    context.res = json(503, { verified: false, error: "verification_unavailable" });
    return;
  }
  const code = (process.env[pack.env] || "").trim();
  if (!code) {
    context.res = json(500, { verified: false, error: "code_not_configured" });
    return;
  }
  const base = process.env.SQUARE_ENVIRONMENT === "sandbox"
    ? "https://connect.squareupsandbox.com"
    : "https://connect.squareup.com";
  let order;
  try {
    const res = await fetch(base + "/v2/orders/" + encodeURIComponent(orderId), {
      method: "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Square-Version": SQUARE_API_VERSION,
        "Content-Type": "application/json"
      }
    });
    if (res.status === 404) {
      context.res = json(200, { verified: false, error: "order_not_found" });
      return;
    }
    if (!res.ok) {
      context.res = json(502, { verified: false, error: "square_error" });
      return;
    }
    const data = await res.json();
    order = data.order;
  } catch (e) {
    context.log("order-code: Square request failed: " + (e && e.message));
    context.res = json(502, { verified: false, error: "square_unreachable" });
    return;
  }
  if (!order) {
    context.res = json(200, { verified: false, error: "order_not_found" });
    return;
  }

  // Payment proof: tenders on the order must total exactly the pack price.
  const tenders = Array.isArray(order.tenders) ? order.tenders : [];
  const paidCents = tenders.reduce(function (sum, t) {
    return sum + ((t.amount_money && typeof t.amount_money.amount === "number") ? t.amount_money.amount : 0);
  }, 0);
  const totalCents = order.total_money && typeof order.total_money.amount === "number"
    ? order.total_money.amount
    : null;
  const lineNames = (Array.isArray(order.line_items) ? order.line_items : [])
    .map(function (li) { return li.name || ""; })
    .join(" | ");
  let fresh = false;
  if (order.created_at) {
    const ageMs = Date.now() - Date.parse(order.created_at);
    fresh = Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= MAX_ORDER_AGE_MS;
  }
  if (paidCents !== pack.amountCents || totalCents !== pack.amountCents || !fresh) {
    context.log("order-code: order " + orderId + " did not match pack " + packId +
      " (paid=" + paidCents + ", total=" + totalCents + ", items=" + lineNames + ")");
    context.res = json(200, { verified: false, error: "order_mismatch" });
    return;
  }
  context.res = json(200, { verified: true, pack: packId, code });
};
