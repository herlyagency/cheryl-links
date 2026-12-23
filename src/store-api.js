import { db } from "./api";

// Deliberately separate from site drafts, the public preview and publish_site.
const demoKey = "cheryl-demo-products";
const fields = "id,kind,title,test_price_id";

export async function loadProducts() {
  if (!db) return JSON.parse(localStorage.getItem(demoKey) || "[]");
  const { data, error } = await db
    .from("store_products")
    .select(fields)
    .order("title");
  if (error)
    throw Error(
      "Couldn’t load product drafts. Check owner access and migration 019.",
    );
  return data;
}

export async function saveProduct({ id, kind, title, test_price_id }) {
  const changes = {
    kind,
    title: title.trim(),
    test_price_id: test_price_id || null,
  };
  if (
    !changes.title ||
    changes.title.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(changes.title)
  )
    throw Error("Use a product name of 1–80 characters.");
  if (!["photo", "poster"].includes(kind))
    throw Error("Choose a photo or poster.");
  if (!db) {
    const others = (await loadProducts()).filter((p) => p.id !== id);
    const product = { ...changes, id: id || crypto.randomUUID() };
    localStorage.setItem(demoKey, JSON.stringify([...others, product]));
    return product;
  }
  const products = db.from("store_products");
  const query = id
    ? products.update(changes).eq("id", id)
    : products.insert(changes);
  const { data, error } = await query.select(fields).single();
  if (error?.code === "23505")
    throw Error("Another draft uses that test price.");
  if (error)
    throw Error("Couldn’t save that product. Check the fields and try again.");
  return data;
}

export async function deleteProduct(id) {
  if (!db) {
    const remaining = (await loadProducts()).filter((p) => p.id !== id);
    localStorage.setItem(demoKey, JSON.stringify(remaining));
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
