import React, { useState } from "react";
import { checkReadiness, saveSettings } from "./store-api";
import {
  blockerText,
  money,
  parseMoney,
  POSTER_PRICE_CENTS,
  storeBlockers,
} from "./store-model";

const modes = {
  off: "Off",
  test: "Test (Stripe sandbox, only you can see it)",
  live: "Live (real orders and real money)",
};
const secretNames = {
  test: ["STRIPE_STORE_TEST_KEY", "STRIPE_STORE_TEST_WEBHOOK_SECRET"],
  live: ["STRIPE_STORE_LIVE_KEY", "STRIPE_STORE_LIVE_WEBHOOK_SECRET"],
};

function Readiness({ mode }) {
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState("");
  async function check() {
    setResult(null);
    setMessage("Checking…");
    try {
      setResult(await checkReadiness(mode));
      setMessage("");
    } catch (e) {
      setMessage(e.message);
    }
  }
  const [key, webhook] = secretNames[mode];
  const lines = result && [
    result.key === "ok"
      ? "Stripe key found."
      : result.key === "missing"
        ? `Stripe key missing. Add ${key} to Supabase secrets.`
        : `${key} must be a restricted ${mode} key (rk_${mode}_…).`,
    result.webhook === "ok"
      ? "Webhook signing secret found."
      : `Webhook signing secret ${result.webhook}. Check ${webhook}.`,
    !result.turnstile && "Turnstile secret missing. Live checkout needs it.",
    result.tax === "active"
      ? "Stripe Tax settings are complete."
      : result.tax === "incomplete"
        ? "Stripe Tax isn’t set up. Add your business address in Stripe."
        : "Couldn’t read Stripe Tax settings.",
    result.registrations &&
      (result.registrations.length
        ? `Stripe collects tax in: ${result.registrations.join(", ")}.`
        : "No tax registrations in Stripe, so it will collect no tax anywhere."),
  ];
  return (
    <div className="store-setup">
      <button type="button" className="button" onClick={check}>
        Check {mode} setup
      </button>
      <div role="status">
        {message && <p>{message}</p>}
        {lines && (
          <ul className="store-blockers">
            {lines.filter(Boolean).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function StoreSettings({ settings, onSaved, notify }) {
  const [draft, setDraft] = useState(() => ({
    ...settings,
    countries: settings.ship_countries.join(", "),
    shipping:
      settings.shipping_cents == null
        ? ""
        : String(settings.shipping_cents / 100),
    percent: String(settings.charity_bps / 100),
  }));
  const [busy, setBusy] = useState(false);
  const set = (name) => (e) =>
    setDraft({
      ...draft,
      [name]: e.target.type === "checkbox" ? e.target.checked : e.target.value,
    });
  // Only what is saved decides whether the shop is open.
  const blockers = storeBlockers(settings);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { countries, shipping, percent, ...rest } = draft;
      const ship_countries = [
        ...new Set(
          countries
            .toUpperCase()
            .split(/[\s,]+/)
            .filter(Boolean),
        ),
      ];
      if (ship_countries.some((c) => !/^[A-Z]{2}$/.test(c)))
        throw Error("Use two-letter country codes, such as US, CA.");
      const shipping_cents = shipping.trim() ? parseMoney(shipping) : null;
      if (shipping.trim() && (shipping_cents === null || shipping_cents > 1e5))
        throw Error("Use a shipping price from 0 to 1000, such as 12.50.");
      const charity_bps = Math.round(Number(percent) * 100);
      if (!(charity_bps >= 0 && charity_bps <= 10000))
        throw Error("Use a charity share between 0 and 100%.");
      const text = (name) => rest[name]?.trim() || null;
      const next = {
        ...rest,
        ship_countries,
        shipping_cents,
        charity_bps,
        tax_behavior: rest.tax_behavior || null,
        tax_code: text("tax_code"),
        charity_name: text("charity_name"),
        support_email: text("support_email"),
        returns_policy: text("returns_policy"),
      };
      if (next.tax_code && !/^txcd_\d{8}$/.test(next.tax_code))
        throw Error("Tax codes look like txcd_99999999.");
      if (next.charity_public && !next.charity_name)
        throw Error("Name the charity before mentioning it in the shop.");
      if (
        next.mode === "live" &&
        settings.mode !== "live" &&
        !window.confirm("Open the shop for real orders and real payments?")
      )
        return;
      const saved = await saveSettings(next);
      onSaved(saved);
      const left = storeBlockers(saved).filter((b) => b !== "off");
      notify(
        saved.mode !== "off" && left.length
          ? "Settings saved. The shop stays closed until the list is done."
          : "Settings saved.",
      );
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>Shop settings</h2>
      <div role="status">
        <strong>
          {blockers.length
            ? "The shop is closed."
            : settings.mode === "live"
              ? "The shop is open for real orders."
              : "The test shop is open to you."}
        </strong>
        {blockers.length > 0 && (
          <ul className="store-blockers">
            {blockers.map((name) => (
              <li key={name}>{blockerText[name]}</li>
            ))}
          </ul>
        )}
      </div>
      <form onSubmit={save} className="store-setup">
        <fieldset disabled={busy}>
          <label className="field">
            <span>Mode</span>
            <select value={draft.mode} onChange={set("mode")}>
              {Object.entries(modes).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="two-columns">
            <label className="field">
              <span>Ship to (country codes)</span>
              <input
                value={draft.countries}
                onChange={set("countries")}
                placeholder="Not set"
                autoCapitalize="characters"
              />
            </label>
            <label className="field">
              <span>Shipping price, all destinations ($)</span>
              <input
                value={draft.shipping}
                onChange={set("shipping")}
                placeholder="Not set"
                inputMode="decimal"
              />
            </label>
            <label className="field">
              <span>Sales tax</span>
              <select
                value={draft.tax_behavior || ""}
                onChange={set("tax_behavior")}
              >
                <option value="">Not set</option>
                <option value="exclusive">Added on top of the price</option>
                <option value="inclusive">Already in the price</option>
              </select>
            </label>
            <label className="field">
              <span>Stripe tax code</span>
              <input
                value={draft.tax_code || ""}
                onChange={set("tax_code")}
                placeholder="Not set"
              />
            </label>
          </div>
          <p className="muted small">
            Stripe has no specific code for posters. txcd_99999999 is its
            general code for physical goods. Confirm it with your tax advisor.
          </p>
          {draft.mode !== "off" && (
            <label className="store-check-row">
              <input
                type="checkbox"
                checked={draft.tax_confirmed_mode === draft.mode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    tax_confirmed_mode: e.target.checked ? draft.mode : null,
                  })
                }
              />
              <span>
                I’ve added every place I’m registered to collect sales tax to
                Stripe’s {draft.mode} mode. Anywhere else, Stripe collects no
                tax.
              </span>
            </label>
          )}
          <label className="field">
            <span>Support email shown to buyers</span>
            <input
              type="email"
              value={draft.support_email || ""}
              onChange={set("support_email")}
              placeholder="Not set"
            />
          </label>
          <label className="field">
            <span>Returns policy shown to buyers</span>
            <textarea
              rows={3}
              maxLength={1000}
              value={draft.returns_policy || ""}
              onChange={set("returns_policy")}
              placeholder="Not set"
            />
          </label>
          <div className="two-columns">
            <label className="field">
              <span>Charity share of each price (%)</span>
              <input
                value={draft.percent}
                onChange={set("percent")}
                inputMode="decimal"
              />
            </label>
            <label className="field">
              <span>Charity name</span>
              <input
                value={draft.charity_name || ""}
                onChange={set("charity_name")}
                maxLength={120}
                placeholder="Not chosen yet"
              />
            </label>
          </div>
          <p className="muted small">
            {Number(draft.percent) > 0 &&
              `That is ${money(Math.round(POSTER_PRICE_CENTS * (Number(draft.percent) / 100)))} on a ${money(POSTER_PRICE_CENTS)} poster, before tax and shipping. `}
            It is tracked on every order either way.
          </p>
          <label className="store-check-row">
            <input
              type="checkbox"
              checked={draft.charity_public}
              onChange={set("charity_public")}
            />
            <span>
              Mention the charity in the shop. Some US states regulate this
              promise, so agree it with the charity and check the rules first.
            </span>
          </label>
          <button className="primary" type="submit">
            Save shop settings
          </button>
        </fieldset>
      </form>
      {settings.mode !== "off" && (
        <Readiness key={settings.mode} mode={settings.mode} />
      )}
    </section>
  );
}
