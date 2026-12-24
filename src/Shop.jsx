import React, { useEffect, useRef, useState } from "react";
import GlassBlobs from "./GlassBlobs";
import { countryNames, extraCosts, money, orderMessage } from "./store-model";
import { storeOrder } from "./public-api";
import { turnstileToken } from "./turnstile";
import { safeUrl } from "./model";

/** Announces the shop with no products, prices or actions. */
export function StoreTeaser({
  title = "Coming Soon",
  note = "Signed photos and posters",
}) {
  return (
    <section className="store-teaser" aria-label="Print shop">
      <GlassBlobs />
      <div>
        <p className="store-label">Print shop</p>
        <h2>{title}</h2>
        <p>{note}</p>
      </div>
    </section>
  );
}

const errors = {
  closed: "The shop just closed. Nothing was charged.",
  unavailable: "This print isn’t available right now. Nothing was charged.",
  not_configured: "Checkout isn’t ready yet. Nothing was charged.",
  busy: "Too many tries for now. Please wait an hour and try again.",
  check_failed: "We couldn’t check your browser. Please try again.",
};
const KEY_LIFE_MS = 25 * 60000;

/**
 * Names one purchase attempt. Kept for the tab, so tapping Buy again after a dropped
 * connection or a trip back from Stripe continues the same checkout.
 */
function requestKey(product, fresh) {
  const name = `cheryl-checkout-${product}`;
  try {
    const saved = JSON.parse(sessionStorage.getItem(name));
    if (!fresh && saved && Date.now() - saved.at < KEY_LIFE_MS)
      return saved.key;
  } catch {}
  const key = crypto.randomUUID();
  try {
    sessionStorage.setItem(name, JSON.stringify({ key, at: Date.now() }));
  } catch {}
  return key;
}

function Product({ product: p, flip, source, store, onChange }) {
  const [state, setState] = useState({});
  const box = useRef(null);
  const image = p.image_url && safeUrl(p.image_url, true);
  const [failed, setFailed] = useState(false);
  async function buy() {
    setState({ busy: true });
    try {
      const attempt = async (fresh) =>
        source.buy({
          product: p.id,
          request_key: requestKey(p.id, fresh),
          ...(source.browserCheck && {
            token: await turnstileToken(box.current),
          }),
        });
      let result = await attempt(false);
      if (result.error === "restart") result = await attempt(true);
      const url = safeUrl(result.url || "");
      if (url.startsWith("https://")) {
        if (source.openAsLink) return setState({ url });
        location.assign(url);
        return;
      }
      setState({
        error:
          result.message ||
          errors[result.error] ||
          "Checkout didn’t open. Please try again.",
      });
      if (["closed", "unavailable"].includes(result.error)) onChange();
    } catch {
      setState({ error: "Checkout didn’t open. Please try again." });
    }
  }
  return (
    <article className="shop-item">
      {image && !failed ? (
        <img
          className="shop-photo"
          src={image}
          alt={p.title}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <GlassBlobs tall flip={flip} label="Photo coming soon" />
      )}
      <h3>{p.title}</h3>
      {p.description && <p className="shop-description">{p.description}</p>}
      <p className="shop-price">
        <strong>{money(p.price_cents)}</strong> <span>{extraCosts(store)}</span>
      </p>
      {state.url ? (
        <a className="shop-buy" href={state.url} target="_blank" rel="noopener">
          Open test checkout
        </a>
      ) : (
        <button
          type="button"
          className="shop-buy"
          disabled={state.busy || p.status !== "available"}
          onClick={buy}
        >
          {p.status === "sold_out"
            ? "Sold out"
            : p.status === "coming_soon"
              ? "Coming soon"
              : state.busy
                ? "Opening checkout…"
                : "Buy"}
        </button>
      )}
      <div ref={box} className="shop-check" />
      {state.error && (
        <p className="shop-error" role="alert">
          {state.error}
        </p>
      )}
    </article>
  );
}

/** The shop itself. While it is loading, closed or unreachable, the fallback shows instead. */
export default function Shop({ source, fallback = null }) {
  const [store, setStore] = useState(null);
  const alive = useRef(true);
  const load = () =>
    source
      .load()
      .then((data) => alive.current && setStore(data))
      .catch(() => {});
  useEffect(() => {
    alive.current = true;
    load();
    // Stock moves while the page sits in a background tab.
    const refresh = () => !document.hidden && load();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [source]);
  if (!store?.products?.length) return fallback;
  const charity = store.charity;
  return (
    <section className="shop" id="shop" aria-label="Print shop">
      <header>
        <p className="store-label">
          Print shop{store.mode === "test" && " · Test mode"}
        </p>
        <h2>Signed prints</h2>
      </header>
      <div className="shop-grid">
        {store.products.map((p, i) => (
          <Product
            key={p.id}
            product={p}
            flip={i % 2 === 1}
            source={source}
            store={store}
            onChange={load}
          />
        ))}
      </div>
      {charity && (
        <p className="shop-note">
          {charity.bps / 100}% of each print’s price is donated to{" "}
          {charity.name}.
        </p>
      )}
      <p className="shop-note">
        Ships to {countryNames(store.ship_countries)}.
      </p>
      {(store.returns_policy || store.support_email) && (
        <details className="shop-note">
          <summary>Returns and help</summary>
          {store.returns_policy && <p>{store.returns_policy}</p>}
          {store.support_email && (
            <p>
              <a href={`mailto:${store.support_email}`}>
                {store.support_email}
              </a>
            </p>
          )}
        </details>
      )}
    </section>
  );
}

/** Shown when Stripe sends a buyer back. The order's state comes from the server, not the URL. */
export function OrderStatus() {
  const [query] = useState(() => new URLSearchParams(location.search));
  const token = query.get("order");
  const [order, setOrder] = useState(undefined);
  const [slow, setSlow] = useState(false);
  const canceled = query.get("canceled") === "1";
  useEffect(() => {
    if (!token) return;
    let tries = 0,
      timer,
      alive = true;
    const check = async () => {
      const next = await storeOrder(token).catch(() => undefined);
      if (!alive) return;
      if (next !== undefined) setOrder(next);
      const waiting =
        next === undefined || (next?.status === "pending" && !canceled);
      if (!waiting) return;
      if (++tries < 20) timer = setTimeout(check, 2000);
      else setSlow(true);
    };
    check();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [token]);
  if (!token) return null;
  const [title, text] =
    order === undefined
      ? ["Checking your order…", ""]
      : orderMessage(order, canceled);
  return (
    <section className="order-status" role="status">
      <strong>{title}</strong>
      <p>
        {slow
          ? "This is taking longer than usual. Refresh this page in a minute, and please don’t pay again."
          : text}
      </p>
    </section>
  );
}
