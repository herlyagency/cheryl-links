import React, { useEffect, useState } from "react";
import {
  addDonation,
  clearReview,
  loadCharity,
  loadOrders,
  removeDonation,
  setShipment,
} from "./store-api";
import {
  charityOwed,
  money,
  parseMoney,
  reviewText,
  statusText,
} from "./store-model";

const addressLines = (o) => {
  const a = o.ship_address;
  if (!a) return "";
  return [
    o.ship_name,
    a.line1,
    a.line2,
    [a.city, a.state, a.postal_code].filter(Boolean).join(" "),
    a.country,
  ]
    .filter(Boolean)
    .join("\n");
};

function Order({ order: o, act }) {
  const [tracking, setTracking] = useState(o.tracking || "");
  const blocked = o.review.length > 0 || o.disputed;
  return (
    <article className="store-order">
      <strong>{o.title}</strong>
      <span className={`store-tag ${blocked ? "store-tag-alert" : ""}`}>
        {o.disputed
          ? "Disputed"
          : o.shipped_at && o.status === "paid"
            ? "Shipped"
            : statusText[o.status]}
      </span>
      {!o.livemode && <span className="store-tag">Test</span>}
      <p className="muted">
        {new Date(o.paid_at || o.created_at).toLocaleString()} · Order{" "}
        {o.id.slice(0, 8)}
      </p>
      {o.total_cents != null && (
        <p>
          {money(o.total_cents)} paid: {money(o.unit_cents)} print,{" "}
          {money(o.shipping_cents)} shipping, {money(o.tax_cents || 0)} tax.{" "}
          {o.refunded_cents > 0 && `${money(o.refunded_cents)} refunded. `}
          {money(charityOwed(o))} for charity.
        </p>
      )}
      <p className="muted">
        Printing cost ·{" "}
        {o.print_cost_cents == null
          ? "Not recorded"
          : money(o.print_cost_cents)}
      </p>
      {o.ship_address && <address>{addressLines(o)}</address>}
      {o.email && <p>{o.email}</p>}
      {o.disputed && (
        <p role="alert">
          The buyer’s bank disputed this payment. Answer it in Stripe before
          shipping.
        </p>
      )}
      {o.review.length > 0 && (
        <div role="alert">
          <ul className="store-blockers">
            {o.review.map((name) => (
              <li key={name}>{reviewText[name] || name}</li>
            ))}
          </ul>
          <div className="link-actions">
            <button
              className="button"
              onClick={() => act(() => clearReview(o.id), "Order cleared.")}
            >
              I’ve checked this order
            </button>
          </div>
        </div>
      )}
      {o.status === "paid" && !blocked && (
        <form
          className="link-actions"
          onSubmit={(e) => {
            e.preventDefault();
            act(
              () => setShipment(o.id, true, tracking),
              o.shipped_at ? "Tracking saved." : "Marked as shipped.",
            );
          }}
        >
          <input
            aria-label="Tracking number (optional)"
            placeholder="Tracking number (optional)"
            maxLength={200}
            value={tracking}
            onChange={(e) => setTracking(e.target.value)}
          />
          <button className="primary" type="submit">
            {o.shipped_at ? "Save tracking" : "Mark as shipped"}
          </button>
          {o.shipped_at && (
            <button
              className="button"
              type="button"
              onClick={() =>
                act(() => setShipment(o.id, false), "Marked as not shipped.")
              }
            >
              Not shipped yet
            </button>
          )}
        </form>
      )}
    </article>
  );
}

const sold = ["paid", "refunded", "processing"];
function Orders({ orders, act }) {
  const [all, setAll] = useState(false);
  const pending = orders.filter(
    (o) => o.livemode && o.status === "paid" && !o.shipped_at,
  );
  const priced = pending.filter((o) => o.print_cost_cents != null);
  const missing = pending.length - priced.length;
  const shown = orders.filter((o) => all || sold.includes(o.status));
  const hidden =
    orders.length - orders.filter((o) => sold.includes(o.status)).length;
  return (
    <section className="panel">
      <h2>Orders</h2>
      {pending.length > 0 && (
        <p className="muted">
          Printing estimate for {pending.length} unshipped paid{" "}
          {pending.length === 1 ? "order" : "orders"}
          {orders.length === 200 ? " in the latest 200 orders" : ""} ·{" "}
          <strong>
            {priced.length
              ? money(
                  priced.reduce((total, o) => total + o.print_cost_cents, 0),
                )
              : "Not set"}
          </strong>
          {missing > 0 && ` · ${missing} missing costs excluded`}
        </p>
      )}
      {shown.length ? (
        shown.map((o) => (
          <Order
            key={`${o.id}-${o.status}-${o.shipped_at}-${o.review.length}`}
            order={o}
            act={act}
          />
        ))
      ) : (
        <p>No orders yet.</p>
      )}
      <p className="muted small">
        Issue refunds in Stripe. They appear here on their own, and copies go
        back on sale only when you raise the number yourself.
      </p>
      {hidden > 0 && (
        <button className="button" onClick={() => setAll(!all)}>
          {all ? "Hide" : "Show"} {hidden} unfinished{" "}
          {hidden === 1 ? "checkout" : "checkouts"}
        </button>
      )}
    </section>
  );
}

function Charity({ charity, defaultName, act }) {
  const today = new Date().toLocaleDateString("en-CA");
  const empty = { donated_on: today, amount: "", recipient: defaultName || "" };
  const [form, setForm] = useState(empty);
  const set = (name) => (e) => setForm({ ...form, [name]: e.target.value });
  return (
    <section className="panel">
      <h2>Charity</h2>
      <div className="store-totals">
        <div>
          <strong>{money(charity.accrued)}</strong> set aside from sales
        </div>
        <div>
          <strong>{money(charity.donated)}</strong> donated
        </div>
        <div>
          <strong>{money(charity.accrued - charity.donated)}</strong> still to
          donate
        </div>
      </div>
      <p className="muted small">
        Real orders only, less refunds.
        {charity.test_accrued > 0 &&
          ` Test orders add up to ${money(charity.test_accrued)}, not counted here.`}{" "}
        Stripe pays you the full amount, so send the donation yourself and
        record it here.
      </p>
      {charity.donations.map((d) => (
        <div className="store-row" key={d.id}>
          <div>
            <strong>{money(d.amount_cents)}</strong>
            <p className="muted">
              {d.recipient} · {d.donated_on}
            </p>
          </div>
          <button
            className="button danger"
            onClick={() =>
              window.confirm("Remove this donation from your records?") &&
              act(() => removeDonation(d.id), "Donation removed.")
            }
          >
            Remove
          </button>
        </div>
      ))}
      <details className="store-setup">
        <summary>Record a donation</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            act(async () => {
              const amount_cents = parseMoney(form.amount);
              if (!amount_cents)
                throw Error("Use an amount such as 20 or 12.50.");
              await addDonation({
                donated_on: form.donated_on,
                amount_cents,
                recipient: form.recipient.trim(),
              });
              setForm(empty);
            }, "Donation recorded.");
          }}
        >
          <div className="two-columns">
            <label className="field">
              <span>Amount ($)</span>
              <input
                required
                inputMode="decimal"
                value={form.amount}
                onChange={set("amount")}
              />
            </label>
            <label className="field">
              <span>Date</span>
              <input
                required
                type="date"
                value={form.donated_on}
                onChange={set("donated_on")}
              />
            </label>
          </div>
          <label className="field">
            <span>Paid to</span>
            <input
              required
              pattern=".*\S.*"
              maxLength={120}
              value={form.recipient}
              onChange={set("recipient")}
            />
          </label>
          <button className="primary" type="submit">
            Record donation
          </button>
        </form>
      </details>
    </section>
  );
}

export default function StoreOrders({ charityName, notify }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = async () => {
    try {
      const [orders, charity] = await Promise.all([
        loadOrders(),
        loadCharity(),
      ]);
      setData({ orders, charity });
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);
  async function act(change, message) {
    try {
      await change();
      await load();
      notify(message);
    } catch (e) {
      notify(e.message, true);
    }
  }
  if (error)
    return (
      <section className="panel">
        <h2>Orders</h2>
        {pending.length > 0 && (
          <p className="muted">
            Printing estimate for {pending.length} unshipped paid{" "}
            {pending.length === 1 ? "order" : "orders"}
            {orders.length === 200 ? " in the latest 200 orders" : ""} ·{" "}
            <strong>
              {priced.length
                ? money(
                    priced.reduce((total, o) => total + o.print_cost_cents, 0),
                  )
                : "Not set"}
            </strong>
            {missing > 0 && ` · ${missing} missing costs excluded`}
          </p>
        )}
        <p role="alert">{error}</p>
      </section>
    );
  if (!data) return null;
  return (
    <>
      <Orders orders={data.orders} act={act} />
      <Charity
        key={charityName}
        charity={data.charity}
        defaultName={charityName}
        act={act}
      />
    </>
  );
}
