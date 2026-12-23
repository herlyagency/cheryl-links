import React, { useEffect, useState } from "react";
import { configured } from "./api";
import {
  checkCatalog,
  deleteProduct,
  loadProducts,
  saveProduct,
} from "./store-api";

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
      <h3>Stripe sandbox</h3>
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
          Nothing here enables payments.
        </p>
      </details>
    </section>
  );
}

function Products({ prices, notify }) {
  const [products, setProducts] = useState(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadProducts()
      .then(setProducts)
      .catch((e) => setError(e.message));
  }, []);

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
      else others.push(await saveProduct(draft));
      setProducts(others.sort((a, b) => a.title.localeCompare(b.title)));
      setDraft(null);
      notify(remove ? "Product draft removed." : "Product draft saved.");
    } catch (e) {
      notify(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h3>Product drafts</h3>
      <p className="muted">
        {configured
          ? "Only you can see these drafts."
          : "Demo products stay in this browser."}{" "}
        Save them separately here. Publishing your page never lists them for
        sale.
      </p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !products ? (
        <p>Loading drafts…</p>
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
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Product type</span>
              <select
                value={draft.kind}
                onChange={(e) => setDraft({ ...draft, kind: e.target.value })}
              >
                {Object.entries(kinds).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {configured && (
              <label className="field">
                <span>Test price (optional)</span>
                <select
                  value={draft.test_price_id || ""}
                  onChange={(e) =>
                    setDraft({ ...draft, test_price_id: e.target.value })
                  }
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
                Save product draft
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
            <div className="store-row" key={product.id}>
              <div>
                <strong>{product.title}</strong>
                <p className="muted">
                  {kinds[product.kind]}
                  {product.test_price_id && ` · ${product.test_price_id}`}
                </p>
              </div>
              <button
                className="button"
                onClick={() => setDraft(product)}
                aria-label={`Edit ${product.title}`}
              >
                Edit
              </button>
            </div>
          ))}
          <button
            className="button"
            onClick={() => setDraft({ kind: "photo", title: "" })}
          >
            Add product
          </button>
        </>
      )}
    </section>
  );
}

export default function StoreControls({ site, setSite, Toggle, notify }) {
  const [catalog, setCatalog] = useState(null);
  return (
    <>
      <div className="section-heading">
        <h2>Store</h2>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <h3>Coming Soon</h3>
          <Toggle
            label="Show store teaser"
            value={site.profile.storeTeaser === true}
            onChange={(storeTeaser) =>
              setSite((s) => ({
                ...s,
                profile: { ...s.profile, storeTeaser },
              }))
            }
          />
        </div>
        <p className="muted">
          Show a mystery print below your links, even before you set up Stripe.
          Publish changes to update the page
          {configured ? " on the next site build" : ""}.
        </p>
      </section>
      <StripeCheck catalog={catalog} setCatalog={setCatalog} />
      <Products prices={catalog?.prices || []} notify={notify} />
    </>
  );
}
