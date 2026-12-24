import { sample } from "./model";
const url = import.meta.env.VITE_SUPABASE_URL,
  key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const configured = Boolean(url && key);
// The collector URL can point at the optional location proxy (docs/geo-proxy.md).
export const endpoint = configured
  ? import.meta.env.VITE_ANALYTICS_ENDPOINT || `${url}/functions/v1/collect`
  : "";
export async function publicSite() {
  if (!configured) {
    try {
      return (
        JSON.parse(localStorage.getItem("cheryl-published")) ||
        structuredClone(sample)
      );
    } catch {
      return structuredClone(sample);
    }
  }
  const response = await fetch(`${import.meta.env.BASE_URL}site.json`, {
    cache: "no-cache",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("Public page unavailable");
  const data = await response.json();
  if (!data) throw Error("The owner has not published this page yet.");
  return data;
}

/** 18+ link addresses, released by the adult-links function after its Turnstile check. */
export async function unlockGatedLinks(token) {
  if (!configured) throw Error("Age gate unavailable");
  const response = await fetch(`${url}/functions/v1/adult-links`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("Age gate unavailable");
  const { links } = await response.json();
  return Array.isArray(links) ? links : [];
}

export async function followerTotal() {
  if (!configured) return null;
  const response = await fetch(`${url}/rest/v1/rpc/get_follower_total`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return null;
  return response.json();
}

export async function youtubeLiveStatus() {
  if (!configured) return { status: "setup_required" };
  const response = await fetch(`${url}/functions/v1/live-status`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("Live status unavailable");
  return response.json();
}

async function storeRpc(name, body = {}) {
  if (!configured) return null;
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("Shop unavailable");
  return response.json();
}
/** Asks the server to open a checkout. Resolves with { url } or { error }. */
export async function startCheckout(body, accessToken) {
  const response = await fetch(`${url}/functions/v1/store-checkout`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken && {
        apikey: key,
        Authorization: `Bearer ${accessToken}`,
      }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  return response.json();
}
/** The live shop as visitors see it. Null while it is closed. */
export const publicStore = {
  browserCheck: true,
  load: () => storeRpc("get_store"),
  buy: (body) => startCheckout(body),
};
/** One order's state for the buyer's return page. Null if there is no such order. */
export async function storeOrder(token) {
  return /^[0-9a-f-]{36}$/i.test(token)
    ? storeRpc("get_store_order", { p_token: token })
    : null;
}
