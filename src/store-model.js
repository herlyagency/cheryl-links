// Shop rules and wording shared by the public shop and the admin.
export const POSTER_PRICE_CENTS = 20000;

export const defaultSettings = {
  mode: "off",
  ship_countries: [],
  shipping_cents: null,
  tax_behavior: null,
  tax_code: null,
  tax_confirmed_mode: null,
  charity_bps: 1000,
  charity_name: null,
  charity_public: false,
  support_email: null,
  returns_policy: null,
};

/** Mirrors store_blockers() in migration 020, which is what actually keeps the shop closed. */
export function storeBlockers(s) {
  return [
    s.mode === "off" && "off",
    !s.ship_countries.length && "ship_countries",
    s.shipping_cents == null && "shipping_cents",
    !s.tax_behavior && "tax_behavior",
    !s.tax_code && "tax_code",
    s.mode !== "off" && s.tax_confirmed_mode !== s.mode && "tax_confirmed",
    s.mode === "live" && !s.support_email && "support_email",
    s.mode === "live" && !s.returns_policy && "returns_policy",
  ].filter(Boolean);
}
export const blockerText = {
  off: "The shop is switched off.",
  ship_countries: "Add the countries you ship to.",
  shipping_cents: "Set a shipping price. Use 0 for free shipping.",
  tax_behavior: "Choose whether prices include tax.",
  tax_code: "Add the Stripe tax code for your prints.",
  tax_confirmed: "Confirm your tax registrations for this mode.",
  support_email: "Add a support email for buyers.",
  returns_policy: "Write your returns policy.",
};
export const reviewText = {
  amount: "The amount paid doesn’t match this order.",
  tax: "Stripe didn’t finish calculating tax.",
  address: "The address is missing or outside your shipping countries.",
  oversold: "This was paid after the last copy was gone.",
};
export const statusText = {
  pending: "Checkout open",
  processing: "Payment processing",
  paid: "Paid",
  failed: "Not completed",
  expired: "Expired",
  refunded: "Refunded",
};

export const money = (cents) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);

/** "200" or "12.50" to cents. Null for anything else, so typos never become prices. */
export function parseMoney(text) {
  const match = /^\$?\s*(\d{1,6})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  return match
    ? Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"))
    : null;
}

/** Charity owed on one order: refunds reduce it in proportion. */
export const charityOwed = (o) =>
  ["paid", "refunded"].includes(o.status) && o.total_cents > 0
    ? Math.round(
        (o.charity_cents * Math.max(o.total_cents - o.refunded_cents, 0)) /
          o.total_cents,
      )
    : 0;

export function countryNames(codes) {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const list = codes.map((code) => {
    try {
      return names.of(code) || code;
    } catch {
      return code;
    }
  });
  return list.length > 6
    ? `${list.length} countries`
    : new Intl.ListFormat("en").format(list);
}

/** What a buyer pays on top of the listed price. */
export function extraCosts({ shipping_cents, tax_behavior }) {
  const shipping = shipping_cents
    ? `${money(shipping_cents)} shipping`
    : "Free shipping";
  return tax_behavior === "inclusive"
    ? `${shipping}, tax included`
    : `${shipping}, plus any sales tax`;
}

/** The buyer's return page. "canceled" only means they pressed back on Stripe's page. */
export function orderMessage(order, canceled) {
  if (!order) return ["Order not found", "Check the link, or contact support."];
  const test = order.livemode ? "" : " This was a test order.";
  switch (order.status) {
    case "paid":
      return order.shipped
        ? ["Your order has shipped", `${order.title} is on its way.${test}`]
        : ["Thank you!", `Your order for ${order.title} is confirmed.${test}`];
    case "processing":
      return [
        "Payment processing",
        `Your bank is still working on it. ${order.title} ships once the payment clears.${test}`,
      ];
    case "refunded":
      return ["Order refunded", `${order.title} was refunded.${test}`];
    case "pending":
      return canceled
        ? ["Checkout closed", "Nothing was charged. You can pick it up again."]
        : ["Confirming your payment…", "This usually takes a few seconds."];
    default:
      return ["Checkout ended", "This order didn’t go through."];
  }
}
