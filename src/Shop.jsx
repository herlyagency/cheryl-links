import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import GlassBlobs from "./GlassBlobs";
import { countryNames, extraCosts, money, orderMessage } from "./store-model";
import { storeOrder } from "./public-api";
import { turnstileToken } from "./turnstile";
import { safeUrl } from "./model";

/** The static teaser reveals only its announcement, even without JavaScript. */
export function StoreTeaser({
  title = "Coming Soon",
  note = "Signed photos and posters",
}) {
  return (
    <section className="store-teaser" aria-label="Print shop">
      <details>
        <summary aria-label="About the print shop">
          <GlassBlobs />
        </summary>
        <h2>{title}</h2>
        <p>{note}</p>
      </details>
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

function Product({ sizes, flip, source, store, onChange }) {
  const [selection, select] = useState(null);
  const p =
    sizes.find((item) => item.id === selection) ||
    sizes.find((item) => item.status === "available") ||
    sizes[0];
  const [failed, setFailed] = useState(null);
  const image = p.image_url !== failed && safeUrl(p.image_url, true);
  const [state, setState] = useState({});
  const box = useRef(null);
  const dialog = useRef(null);
  const { charity } = store;
  const count = Number.isInteger(p.remaining) ? `${p.remaining} left` : "";
  const picker = sizes.length > 1 && (
    <select
      className="shop-size"
      aria-label={`Print size for ${p.title}`}
      value={p.id}
      disabled={state.busy}
      onChange={(e) => {
        select(e.target.value);
        setState({});
      }}
    >
      {sizes.map((item) => (
        <option key={item.id} value={item.id}>
          {item.size_label || "Standard"} · {money(item.price_cents)}
          {item.status === "sold_out"
            ? " · Sold out"
            : item.status === "coming_soon"
              ? " · Coming soon"
              : ""}
        </option>
      ))}
    </select>
  );
  const poster = useRef(null);
  useEffect(() => {
    if (
      !window.IntersectionObserver ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const node = poster.current;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          node.classList.add("shop-arrived");
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px 12px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  async function buy() {
    if (state.busy || p.status !== "available") return;
    // Both entry points use one checkout. Keep any browser challenge or error visible.
    const quick = !dialog.current.open;
    if (quick) dialog.current.showModal();
    setState({ busy: true, quick });
    try {
      const attempt = async (fresh) => {
        const token =
          source.browserCheck && (await turnstileToken(box.current));
        if (!dialog.current?.open) return {};
        return source.buy({
          product: p.id,
          request_key: requestKey(p.id, fresh),
          ...(token && { token }),
        });
      };
      let result = await attempt(false);
      if (result.error === "restart" && dialog.current?.open)
        result = await attempt(true);
      if (!dialog.current?.open) return setState({});
      const url = safeUrl(result.url || "");
      if (url.startsWith("https://")) {
        if (source.openAsLink) return setState({ url });
        location.assign(url);
        dialog.current.close();
        setState({});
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
    <div className="shop-print">
      <button
        type="button"
        className="shop-poster"
        ref={poster}
        aria-label={`View ${p.title}`}
        aria-haspopup="dialog"
        onClick={() => dialog.current.showModal()}
      >
        {image ? (
          <>
            <img className="shop-glow" src={image} alt="" loading="lazy" />
            <img
              className="shop-art"
              src={image}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setFailed(p.image_url)}
            />
          </>
        ) : (
          <GlassBlobs tall flip={flip} />
        )}
      </button>
      {picker}
      {p.status === "available" ? (
        <button
          type="button"
          className="shop-quick"
          onClick={buy}
          disabled={state.busy}
          aria-label={`Buy now — ${p.title}, ${money(p.price_cents)} ${count}`}
        >
          Buy now
          {count && <span>{count}</span>}
        </button>
      ) : p.status === "sold_out" ? (
        <span className="shop-sold">Sold out</span>
      ) : null}
      <dialog
        className="shop-dialog"
        ref={dialog}
        aria-label={p.title}
        onClose={() => {
          if (!state.busy) setState({});
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current.close();
        }}
      >
        <button
          type="button"
          className="shop-close"
          aria-label="Close print"
          onClick={() => dialog.current.close()}
        >
          <X size={20} />
        </button>
        <article className="shop-detail">
          {state.quick ? (
            <div className="shop-opening" role="status">
              <strong>
                {p.title} · {p.size_label && `${p.size_label} · `}
                {money(p.price_cents)}
              </strong>
              <p>Opening checkout…</p>
            </div>
          ) : (
            <>
              {image ? (
                <img
                  className="shop-preview"
                  loading="lazy"
                  src={image}
                  alt={p.title}
                />
              ) : (
                <p>Photo coming soon</p>
              )}
              {store.mode === "test" && <p>Test mode</p>}
              <div className="shop-heading">
                <h3>{p.title}</h3>
                <strong>{money(p.price_cents)}</strong>
              </div>
              {picker ||
                (p.size_label && <p className="shop-note">{p.size_label}</p>)}
              {p.description && (
                <p className="shop-description">{p.description}</p>
              )}
              <p className="shop-note">
                {count && `${count} · `}
                {extraCosts(store)}. Ships to{" "}
                {countryNames(store.ship_countries)}.
              </p>
              {state.url ? (
                <a
                  className="shop-buy"
                  href={state.url}
                  target="_blank"
                  rel="noopener"
                >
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
                        : "Buy now"}
                </button>
              )}
            </>
          )}
          <div ref={box} className="shop-check" />
          {state.error && (
            <p className="shop-error" role="alert">
              {state.error}
            </p>
          )}
          {charity && (
            <p className="shop-note">
              {charity.bps / 100}% of each print’s price is donated to{" "}
              {charity.name}.
            </p>
          )}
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
        </article>
      </dialog>
    </div>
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
    // Refresh visible galleries and recheck when returning from checkout.
    const refresh = () => !document.hidden && load();
    document.addEventListener("visibilitychange", refresh);
    const timer = setInterval(refresh, 60000);
    return () => {
      clearInterval(timer);
      alive.current = false;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [source]);
  if (!store?.products?.length) return fallback;
  const groups = new Map();
  for (const product of store.products) {
    const key = product.print_group || product.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(product);
  }
  return (
    <section className="shop" id="shop" aria-label="Print shop">
      <div className="shop-grid">
        {Array.from(groups, ([key, sizes], i) => (
          <Product
            key={key}
            sizes={sizes}
            flip={i % 2 === 1}
            source={source}
            store={store}
            onChange={load}
          />
        ))}
      </div>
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
