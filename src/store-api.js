import { db } from "./api";
import { startCheckout } from "./public-api";
import { defaultSettings, storeBlockers } from "./store-model";

// Deliberately separate from site drafts, the public preview and publish_site.
const demoKey = "cheryl-demo-products";
const fields =
  "id,print_group,size_label,print_cost_cents,kind,title,test_price_id,price_cents,stock,listed,description,image_url";
const demo = (key, fallback) =>
  JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback));
const saveDemo = (key, value) =>
  localStorage.setItem(key, JSON.stringify(value));

export async function loadProducts() {
  if (!db) return demo(demoKey, []);
  const { data, error } = await db
    .from("store_products")
    .select(fields)
    .order("title");
  if (error)
    throw Error(
      "Couldn’t load products. Check owner access and migrations through 023.",
    );
  return data;
}

/** `saved` is the product as it was loaded, so an edit never undoes a sale made meanwhile. */
export async function saveProduct(draft, saved) {
  const changes = {
    ...(!draft.id && draft.print_group && { print_group: draft.print_group }),
    size_label: draft.size_label?.trim() || null,
    print_cost_cents: draft.print_cost_cents ?? null,
    kind: draft.kind,
    title: draft.title.trim(),
    test_price_id: draft.test_price_id || null,
    price_cents: draft.price_cents ?? null,
    stock: draft.stock ?? 0,
    listed: draft.listed === true,
    description: (draft.description || "").trim(),
    image_url: draft.image_url || null,
  };
  if (
    !changes.title ||
    changes.title.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(changes.title)
  )
    throw Error("Use a product name of 1–80 characters.");
  if (!["photo", "poster"].includes(changes.kind))
    throw Error("Choose a photo or poster.");
  if (
    changes.price_cents !== null &&
    !(changes.price_cents >= 100 && changes.price_cents <= 1000000)
  )
    throw Error("Use a price between $1 and $10,000.");
  if (changes.listed && changes.price_cents === null)
    throw Error("Set a price before showing this in the shop.");
  if (
    !Number.isInteger(changes.stock) ||
    changes.stock < 0 ||
    changes.stock > 10000
  )
    throw Error("Use a whole number of copies, from 0 to 10,000.");
  if (
    changes.print_cost_cents != null &&
    (!Number.isInteger(changes.print_cost_cents) ||
      changes.print_cost_cents < 0 ||
      changes.print_cost_cents > 1000000)
  )
    throw Error("Use a printing cost between $0 and $10,000.");
  if (changes.description.length > 300)
    throw Error("Keep the description under 300 characters.");
  if (changes.image_url && !/^https:\/\/[^\s"'<>\\]+$/.test(changes.image_url))
    throw Error("Use a photo address that starts with https://.");
  if (!db) {
    const others = (await loadProducts()).filter((p) => p.id !== draft.id);
    const product = {
      ...changes,
      print_group: draft.print_group || draft.id || crypto.randomUUID(),
      id: draft.id || crypto.randomUUID(),
    };
    saveDemo(demoKey, [...others, product]);
    return product;
  }
  const products = db.from("store_products");
  let query;
  if (!draft.id) query = products.insert(changes);
  else if (changes.stock === saved.stock) {
    const { stock, ...rest } = changes;
    query = products.update(rest).eq("id", draft.id);
  } else
    query = products
      .update(changes)
      .eq("id", draft.id)
      .eq("stock", saved.stock);
  const { data, error } = await query.select(fields).single();
  if (error?.code === "23505")
    throw Error("This size or test price is already in use.");
  if (error?.code === "PGRST116" && draft.id)
    throw Error(
      "A copy sold or came back while you were editing. Reopen this product and set the copies again.",
    );
  if (error)
    throw Error("Couldn’t save that product. Check the fields and try again.");
  return data;
}

export async function deleteProduct(id) {
  if (!db) {
    saveDemo(
      demoKey,
      (await loadProducts()).filter((p) => p.id !== id),
    );
    return;
  }
  const { error } = await db
    .from("store_products")
    .delete()
    .eq("id", id)
    .select("id")
    .single();
  if (error) throw Error("Couldn’t remove that draft. Refresh and try again.");
}

export async function checkCatalog() {
  if (!db) throw Error("Connect Supabase to check the Stripe sandbox.");
  const { data, error } = await db.functions.invoke("store-catalog", {
    body: {},
  });
  if (error)
    throw Error("Check owner access and the store-catalog function setup.");
  return data;
}

const settingsKey = "cheryl-demo-store-settings";
const settingFields = Object.keys(defaultSettings);
export async function loadSettings() {
  if (!db) return { ...defaultSettings, ...demo(settingsKey, {}) };
  const { data, error } = await db
    .from("store_settings")
    .select(settingFields.join())
    .eq("id", 1)
    .single();
  if (error)
    throw Error(
      "Couldn’t load shop settings. Check that migrations through 023 ran.",
    );
  return data;
}
export async function saveSettings(settings) {
  const changes = Object.fromEntries(
    settingFields.map((name) => [name, settings[name] ?? null]),
  );
  if (!db) {
    if (changes.mode === "live")
      throw Error("The demo can’t take real orders. Choose test mode.");
    saveDemo(settingsKey, changes);
    return changes;
  }
  const { data, error } = await db
    .from("store_settings")
    .update({ ...changes, updated_at: new Date().toISOString() })
    .eq("id", 1)
    .select(settingFields.join())
    .single();
  if (error)
    throw Error("Couldn’t save shop settings. Check the fields and try again.");
  return data;
}
export async function checkReadiness(mode) {
  if (!db) throw Error("Connect Supabase to check Stripe.");
  const { data, error } = await db.functions.invoke("store-readiness", {
    body: { mode },
  });
  if (error)
    throw Error("Check owner access and the store-readiness function setup.");
  return data;
}

export async function loadOrders() {
  if (!db) return [];
  const { data, error } = await db
    .from("store_orders")
    .select(
      "id,created_at,livemode,title,print_cost_cents,unit_cents,shipping_cents,tax_cents,total_cents,charity_cents,refunded_cents,status,review,disputed,email,ship_name,ship_address,paid_at,shipped_at,tracking",
    )
    .order("created_at", { ascending: false })
    .limit(200);
  if (error)
    throw Error("Couldn’t load orders. Check that migrations through 023 ran.");
  return data;
}
export async function setShipment(id, shipped, tracking) {
  const { error } = await db.rpc("set_store_shipment", {
    p_order: id,
    p_shipped: shipped,
    p_tracking: tracking || null,
  });
  if (error)
    throw Error(
      "This order can’t be marked as shipped. Refresh and check its status.",
    );
}
export async function clearReview(id) {
  const { error } = await db.rpc("clear_store_review", { p_order: id });
  if (error) throw Error("Couldn’t update that order. Try again.");
}

const donationsKey = "cheryl-demo-donations";
export async function loadCharity() {
  if (!db) {
    const donations = demo(donationsKey, []);
    return {
      accrued: 0,
      test_accrued: 0,
      donated: donations.reduce((sum, d) => sum + d.amount_cents, 0),
      donations,
    };
  }
  const [totals, list] = await Promise.all([
    db.rpc("store_charity"),
    db
      .from("store_donations")
      .select("id,donated_on,amount_cents,recipient")
      .order("donated_on", { ascending: false }),
  ]);
  if (totals.error || list.error)
    throw Error(
      "Couldn’t load charity totals. Check that migrations through 023 ran.",
    );
  return { ...totals.data, donations: list.data };
}
export async function addDonation(donation) {
  if (!db)
    return saveDemo(donationsKey, [
      { ...donation, id: crypto.randomUUID() },
      ...demo(donationsKey, []),
    ]);
  const { error } = await db.from("store_donations").insert(donation);
  if (error)
    throw Error("Couldn’t record that donation. Check the fields and retry.");
}
export async function removeDonation(id) {
  if (!db)
    return saveDemo(
      donationsKey,
      demo(donationsKey, []).filter((d) => d.id !== id),
    );
  const { error } = await db.from("store_donations").delete().eq("id", id);
  if (error) throw Error("Couldn’t remove that donation. Try again.");
}

/** The sandbox shop, for the signed-in owner only. The local demo shows it without a checkout. */
export const testStore = {
  openAsLink: true,
  async load() {
    if (db) {
      const { data, error } = await db.rpc("get_store");
      if (error) throw Error("Shop unavailable");
      return data?.mode === "test" ? data : null;
    }
    const settings = await loadSettings();
    if (settings.mode !== "test" || storeBlockers(settings).length) return null;
    return {
      ...settings,
      charity: settings.charity_public
        ? { name: settings.charity_name, bps: settings.charity_bps }
        : null,
      products: (await loadProducts())
        .filter((p) => p.listed && p.price_cents)
        .map((p) => ({
          ...p,
          remaining: p.stock,
          status: p.stock > 0 ? "available" : "sold_out",
        })),
    };
  },
  async buy(body) {
    if (!db)
      return {
        error: "demo",
        message:
          "This is the local demo. Connect Supabase and a Stripe sandbox to open a test checkout.",
      };
    const { data } = await db.auth.getSession();
    return startCheckout(body, data.session?.access_token);
  },
};
