import React, { useEffect, useState } from "react";
import { configured, upload } from "./api";
import GlassBlobs from "./GlassBlobs";
import Shop from "./Shop";
import StoreOrders from "./StoreOrders";
import StoreSettings from "./StoreSettings";
import {
  checkCatalog,
  deleteProduct,
  loadProducts,
  loadSettings,
  saveProduct,
  testStore,
} from "./store-api";
import { money, parseMoney, POSTER_PRICE_CENTS } from "./store-model";

const kinds = { photo: "Signed photo", poster: "Poster" };
const messages = {
  missing: "No sandbox key configured.",
  invalid: "Use a restricted test key. Live and full-access keys are blocked.",
  refused:
    "Stripe refused the request. Check the test key and its read permissions.",
  unavailable: "Couldn’t verify the sandbox. Try again later.",
};

function StripeCheck({ catalog, setCatalog }) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  async function check() {
    setChecking(true);
    setCatalog(null);
    setError("");
    try {
      setCatalog(await checkCatalog());
    } catch (e) {
      setError(e.message);
    } finally {
      setChecking(false);
    }
  }
  function status() {
    if (!configured) return "Local demo · No Stripe access.";
    if (checking) return "Checking read access…";
    if (error) return error;
    if (!catalog) return "Access hasn’t been checked.";
    if (catalog.status !== "verified")
      return messages[catalog.status] || messages.unavailable;
    const count = catalog.prices.length;
    const limit = catalog.more ? " among the first 100 results" : "";
    return `Read access verified. ${count} eligible test ${count === 1 ? "price" : "prices"}${limit}.`;
  }

  return (
    <section className="panel">
      <h2>Stripe sandbox</h2>
      <p role="status">{status()}</p>
      {configured && (
        <button className="button" disabled={checking} onClick={check}>
          Check test connection
        </button>
      )}
      <details className="store-setup">
        <summary>Set up read-only access</summary>
        <p>
          In a Stripe sandbox, create a restricted test key with read access to
          Products and Prices only. Save it in Supabase Edge Function Secrets as{" "}
          <code>STRIPE_TEST_RESTRICTED_KEY</code>. Deploy the{" "}
          <code>store-catalog</code> function and check the connection here.
        </p>
        <p>
          Only active, fixed, one-time test prices are available for pairing.
          This check never enables payments, and the shop charges the price
          saved with each product below, not these test prices.
        </p>
      </details>
    </section>
  );
}

const priceField = (cents) => (cents == null ? "" : String(cents / 100));
const newPoster = {
  kind: "poster",
  title: "",
  price: priceField(POSTER_PRICE_CENTS),
  cost: "",
  stock: 0,
  description: "",
};

function Products({ prices, notify, onChange }) {
  const [products, setProducts] = useState(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadProducts()
      .then(setProducts)
      .catch((e) => setError(e.message));
  }, []);
  const set = (name) => (e) => setDraft({ ...draft, [name]: e.target.value });
  // Copies sell while this tab is open, so editing starts from the saved product as it is now.
  async function edit(id) {
    try {
      const fresh = await loadProducts();
      setProducts(fresh);
      const product = fresh.find((p) => p.id === id);
      if (!product) return notify("That product was removed.", true);
      setSaved(product);
      setDraft({
        stock: 0,
        ...product,
        price: priceField(product.price_cents),
        cost: priceField(product.print_cost_cents),
      });
    } catch (e) {
      notify(e.message, true);
    }
  }

  async function commit(remove = false) {
    if (
      remove &&
      !window.confirm("Remove this product draft? This won’t change Stripe.")
    )
      return;
    setBusy(true);
    try {
      const others = products.filter((p) => p.id !== draft.id);
      if (remove) await deleteProduct(draft.id);
      else {
        const { price, cost, ...product } = draft;
        const print_cost_cents = cost.trim() ? parseMoney(cost) : null;
        if (cost.trim() && print_cost_cents === null)
          throw Error("Enter the cost per print, for example 19.50.");
        const siblings = others.filter(
          (p) => (p.print_group || p.id) === draft.print_group,
        );
        const normalize = (label) =>
          label?.toLowerCase().replace(/×/g, "x").replace(/\s/g, "");
        if (siblings.length && !product.size_label?.trim())
          throw Error("Enter a size for this print.");
        if (
          siblings.some(
            (p) => normalize(p.size_label) === normalize(product.size_label),
          )
        )
          throw Error("This print already has that size.");
        const price_cents = price.trim() ? parseMoney(price) : null;
        if (price.trim() && price_cents === null)
          throw Error("Use a price such as 200 or 19.50.");
        others.push(
          await saveProduct(
            {
              ...product,
              print_cost_cents,
              price_cents,
              stock: Number(product.stock),
            },
            saved,
          ),
        );
      }
      setProducts(others.sort((a, b) => a.title.localeCompare(b.title)));
      setDraft(null);
      onChange();
      notify(remove ? "Product removed." : "Product saved.");
    } catch (e) {
      notify(e.message, true);
    } finally {
      setBusy(false);
    }
  }
  async function addPhoto(file) {
    if (!file) return;
    setBusy(true);
    try {
      const image_url = await upload(file);
      setDraft((d) => ({ ...d, image_url }));
    } catch (e) {
      notify(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>Products</h2>
      <p className="muted">
        {configured
          ? "Products stay private until you show them in the shop and the shop is open."
          : "Demo products stay in this browser."}
      </p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !products ? (
        <p>Loading products…</p>
      ) : draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            commit();
          }}
        >
          <fieldset disabled={busy}>
            <label className="field">
              <span>Product name</span>
              <input
                required
                maxLength={80}
                value={draft.title}
                onChange={set("title")}
              />
            </label>
            <div className="two-columns">
              <label className="field">
                <span>Print size</span>
                <input
                  list="print-sizes"
                  maxLength={32}
                  placeholder="18 × 24 in"
                  value={draft.size_label || ""}
                  onChange={set("size_label")}
                />
                <datalist id="print-sizes">
                  {[
                    "8 × 10 in",
                    "16 × 20 in",
                    "18 × 24 in",
                    "22 × 28 in",
                    "24 × 36 in",
                    "36 × 48 in",
                  ].map((size) => (
                    <option key={size} value={size} />
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span>Print cost per copy ($) · private</span>
                <input
                  inputMode="decimal"
                  placeholder="Not set"
                  value={draft.cost}
                  onChange={set("cost")}
                />
              </label>
              <label className="field">
                <span>Product type</span>
                <select value={draft.kind} onChange={set("kind")}>
                  {Object.entries(kinds).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Customer price ($)</span>
                <input
                  inputMode="decimal"
                  value={draft.price}
                  onChange={set("price")}
                />
              </label>
              <label className="field">
                <span>Copies left to sell · shown in shop</span>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  step={1}
                  required
                  value={draft.stock}
                  onChange={set("stock")}
                />
              </label>
            </div>
            <label className="field">
              <span>Description (optional)</span>
              <textarea
                rows={2}
                maxLength={300}
                value={draft.description || ""}
                onChange={set("description")}
              />
            </label>
            <div className="store-photo-field">
              {draft.image_url ? (
                <img className="shop-photo" src={draft.image_url} alt="" />
              ) : (
                <GlassBlobs tall />
              )}
              <div>
                <label className="field">
                  <span>Photo</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => addPhoto(e.target.files[0])}
                  />
                </label>
                {draft.image_url ? (
                  <button
                    className="button"
                    type="button"
                    onClick={() => setDraft({ ...draft, image_url: null })}
                  >
                    Remove photo
                  </button>
                ) : (
                  <p className="muted small">
                    Without a photo, visitors see moving glass and can’t buy.
                  </p>
                )}
              </div>
            </div>
            <label className="store-check-row">
              <input
                type="checkbox"
                checked={draft.listed === true}
                onChange={(e) =>
                  setDraft({ ...draft, listed: e.target.checked })
                }
              />
              <span>Show in the shop</span>
            </label>
            {configured && (
              <label className="field">
                <span>Test price (optional)</span>
                <select
                  value={draft.test_price_id || ""}
                  onChange={set("test_price_id")}
                >
                  <option value="">No test price</option>
                  {draft.test_price_id &&
                    !prices.some((p) => p.id === draft.test_price_id) && (
                      <option value={draft.test_price_id}>
                        {draft.test_price_id} · Unverified
                      </option>
                    )}
                  {prices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.id}
                    </option>
                  ))}
                </select>
                {!prices.length && (
                  <span>
                    Check the Stripe connection to load available test prices.
                  </span>
                )}
              </label>
            )}
            <div className="link-actions">
              <button className="primary" type="submit">
                Save product
              </button>
              <button
                className="button"
                type="button"
                onClick={() => setDraft(null)}
              >
                Cancel
              </button>
              {draft.id && (
                <button
                  className="button danger"
                  type="button"
                  onClick={() => commit(true)}
                >
                  Remove
                </button>
              )}
            </div>
          </fieldset>
        </form>
      ) : (
        <>
          {products.map((product) => (
            <div className="store-row store-product-row" key={product.id}>
              <div>
                <strong>
                  {[product.title, product.size_label]
                    .filter(Boolean)
                    .join(" · ")}
                </strong>
                <span className="store-tag">
                  {product.listed ? "In shop" : "Private"}
                </span>
                <p className="muted">
                  {[
                    kinds[product.kind],
                    product.price_cents
                      ? money(product.price_cents)
                      : "No price",
                    `${product.stock ?? 0} left`,
                    product.print_cost_cents == null
                      ? "Print cost not set"
                      : `${money(product.print_cost_cents)} per print · ${money(product.print_cost_cents * product.stock)} to print all remaining`,
                    !product.image_url && "No photo",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="link-actions">
                <button
                  className="button"
                  onClick={() => {
                    if (!product.size_label)
                      return notify(
                        "Edit this print and save its current size first.",
                        true,
                      );
                    setSaved(null);
                    setDraft({
                      ...newPoster,
                      kind: product.kind,
                      title: product.title,
                      description: product.description
                        ?.replace(
                          product.size_label.replace(/ in$/, " inches"),
                          "",
                        )
                        .replace(product.size_label, "")
                        .trim(),
                      image_url: product.image_url,
                      print_group: product.print_group || product.id,
                      price: "",
                    });
                  }}
                >
                  Add size
                </button>
                <button
                  className="button"
                  onClick={() => edit(product.id)}
                  aria-label={`Edit ${product.title}`}
                >
                  Edit
                </button>
              </div>
            </div>
          ))}
          <button
            className="button"
            onClick={() => {
              setSaved(null);
              setDraft(newPoster);
            }}
          >
            Add product
          </button>
        </>
      )}
    </section>
  );
}

function TestShop() {
  return (
    <section className="panel">
      <h2>Test shop</h2>
      <p className="muted">
        Only you can see this. It takes Stripe’s test cards, never real money.
      </p>
      <div className="test-shop">
        <Shop
          source={testStore}
          fallback={
            <p>
              Choose test mode, finish the settings above, and show at least one
              product.
            </p>
          }
        />
      </div>
    </section>
  );
}

export default function StoreControls({ site, setSite, Toggle, notify }) {
  const [catalog, setCatalog] = useState(null);
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState("");
  // Reloads the test shop after a product or setting changes.
  const [version, setVersion] = useState(0);
  const changed = () => setVersion((v) => v + 1);
  useEffect(() => {
    loadSettings()
      .then(setSettings)
      .catch((e) => setError(e.message));
  }, []);
  const toggle = (name) => (value) =>
    setSite((s) => ({ ...s, profile: { ...s.profile, [name]: value } }));
  return (
    <>
      <section className="panel">
        <div className="panel-heading">
          <h2>Coming Soon teaser</h2>
          <Toggle
            compact
            label="Show store teaser"
            value={site.profile.storeTeaser === true}
            onChange={toggle("storeTeaser")}
          />
        </div>
        <p className="muted">
          No Stripe setup required. Publish to update the teaser
          {configured ? " on the next site build" : ""}.
        </p>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>Shop on the public page</h2>
          <Toggle
            compact
            label="Show shop on the public page"
            value={site.profile.storeOpen === true}
            onChange={toggle("storeOpen")}
          />
        </div>
        <p className="muted">
          Replaces the teaser once the shop is live. Until then visitors see the
          teaser if it’s on, or nothing. Publish to apply.
        </p>
      </section>
      {error && (
        <section className="panel">
          <h2>Shop settings</h2>
          <p role="alert">{error}</p>
        </section>
      )}
      {settings && (
        <StoreSettings
          settings={settings}
          onSaved={(saved) => {
            setSettings(saved);
            changed();
          }}
          notify={notify}
        />
      )}
      <Products
        prices={catalog?.prices || []}
        notify={notify}
        onChange={changed}
      />
      {settings?.mode === "test" && <TestShop key={version} />}
      {settings && (
        <StoreOrders charityName={settings.charity_name} notify={notify} />
      )}
      <StripeCheck catalog={catalog} setCatalog={setCatalog} />
    </>
  );
}
