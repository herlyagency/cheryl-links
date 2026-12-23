// Owner-initiated, read-only check. Never accept credentials or Stripe URLs from clients.
export function catalogHandler({ cors, isOwner, readKey, request = fetch }) {
  return async (req) => {
    const headers = cors(req);
    const reply = (data, status = 200) =>
      Response.json(data, { status, headers });
    if (req.method === "OPTIONS") return new Response(null, { headers });
    if (req.method !== "POST") return reply({}, 405);
    try {
      if (!(await isOwner(req))) return reply({}, 403);
      const key = readKey();
      if (!key) return reply({ status: "missing" });
      if (!/^rk_test_[A-Za-z0-9]+$/.test(key))
        return reply({ status: "invalid" });

      const url = new URL("https://api.stripe.com/v1/prices");
      url.search = new URLSearchParams({
        active: "true",
        type: "one_time",
        limit: "100",
        "expand[]": "data.product",
      }).toString();
      const response = await request(url, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      if ([401, 403].includes(response.status))
        return reply({ status: "refused" });
      if (!response.ok) return reply({ status: "unavailable" });

      const list = await response.json();
      if (
        list?.object !== "list" ||
        list.url !== "/v1/prices" ||
        !Array.isArray(list.data) ||
        typeof list.has_more !== "boolean" ||
        !list.data.every(
          (p) =>
            p?.object === "price" &&
            p.livemode === false &&
            p.product?.object === "product" &&
            p.product.livemode === false,
        )
      )
        return reply({ status: "unavailable" });

      // Exclude archived products, recurring, variable, tiered and free prices.
      // Only send the owner the fields needed to identify the test price.
      const prices = list.data
        .filter(
          (p) =>
            p.active === true &&
            p.product.active === true &&
            p.type === "one_time" &&
            p.billing_scheme === "per_unit" &&
            Number.isSafeInteger(p.unit_amount) &&
            p.unit_amount > 0 &&
            !p.transform_quantity &&
            !p.custom_unit_amount &&
            typeof p.id === "string" &&
            /^price_[a-zA-Z0-9]{1,100}$/.test(p.id) &&
            typeof p.product.name === "string" &&
            p.product.name.trim(),
        )
        .map((p) => ({ id: p.id, name: p.product.name.slice(0, 100) }));
      return reply({ status: "verified", prices, more: list.has_more });
    } catch {
      // Never reflect upstream errors, credentials or metadata to the client.
      return reply({ status: "unavailable" });
    }
  };
}
