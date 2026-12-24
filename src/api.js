import { createClient } from "@supabase/supabase-js";
import { sample, validateSite } from "./model";
const url = import.meta.env.VITE_SUPABASE_URL,
  key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const configured = Boolean(url && key);
export const db = configured ? createClient(url, key) : null;
const copy = (v) => structuredClone(v);
export function demoDraft() {
  try {
    return JSON.parse(localStorage.getItem("cheryl-draft")) || copy(sample);
  } catch {
    return copy(sample);
  }
}
export async function owner() {
  const { data, error } = await db.rpc("is_owner");
  if (error) throw error;
  return data === true;
}
export async function loadDraft() {
  if (!db) return demoDraft();
  const { data, error } = await db
    .from("site_drafts")
    .select("config")
    .eq("id", 1)
    .single();
  if (error) throw error;
  return data.config;
}
export async function saveDraft(site) {
  validateSite(site);
  if (!db) {
    localStorage.setItem("cheryl-draft", JSON.stringify(site));
    return;
  }
  const { error } = await db
    .from("site_drafts")
    .update({ config: site, updated_at: new Date().toISOString() })
    .eq("id", 1)
    .select("id")
    .single();
  if (error) throw error;
}
export async function publish(site) {
  await saveDraft(site);
  if (!db) {
    localStorage.setItem("cheryl-published", JSON.stringify(site));
    return;
  }
  const { error } = await db.rpc("publish_site");
  if (error) throw error;
}
/** Starts the GitHub Pages deploy now instead of waiting for the hourly run. */
export async function forceDeploy() {
  if (!db) throw Error("Connect Supabase to deploy.");
  const { data, error } = await db.functions.invoke("deploy-now", { body: {} });
  if (error || !data?.ok)
    throw Error(
      data?.error ||
        "Force update unavailable. Check the deploy-now function and its GitHub token.",
    );
}
export async function upload(file) {
  if (!db)
    throw Error(
      "Connect Supabase to upload images. You can use a hosted image URL in the demo.",
    );
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 3 * 1024 * 1024
  )
    throw Error("Use a PNG, JPEG or WebP under 3 MB.");
  const bitmap = await createImageBitmap(file);
  if (bitmap.width > 4096 || bitmap.height > 4096) {
    bitmap.close();
    throw Error("Maximum image size is 4096 × 4096.");
  }
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const compressed = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/webp", 0.82),
  );
  if (compressed && compressed.size < file.size) file = compressed;
  const path =
    crypto.randomUUID() +
    "." +
    { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[
      file.type
    ];
  const { error } = await db.storage
    .from("images")
    .upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return db.storage.from("images").getPublicUrl(path).data.publicUrl;
}
/** Aggregated analytics computed in Postgres (no raw events leave the database). */
export async function summaryStats(from, to, tz) {
  if (!db) return null;
  const { data, error } = await db.rpc("analytics_summary", {
    p_from: from,
    p_to: to,
    p_tz: tz,
  });
  if (error) throw error;
  return data;
}
/** Age-gate funnel; null if it can't be read (e.g. migration 018 not applied yet). */
export async function ageGateStats(from, to) {
  if (!db) return null;
  const { data, error } = await db.rpc("age_gate_summary", {
    p_from: from,
    p_to: to,
  });
  return error ? null : data;
}
/** Raw events, used only for the CSV export. */
export async function stats(from, to) {
  if (!db) return { events: [], limited: false };
  const { data, error } = await db.rpc("analytics_report", {
    p_from: from,
    p_to: to,
  });
  if (error) throw error;
  return data;
}

export async function fetchLinkPreview(url) {
  if (!db) return null;
  const { data, error } = await db.functions.invoke("link-preview", {
    body: { url },
  });
  if (error)
    throw Error("Link preview unavailable. You can upload an image instead.");
  return data || null;
}
export async function syncFollowers() {
  if (!db) return { accounts: [], total: null };
  const { data, error } = await db.functions.invoke("sync-followers", {
    body: {},
  });
  if (error)
    throw Error(
      "Follower sync unavailable. Check the function deployment and account connections.",
    );
  return data;
}
export async function loadFollowers() {
  if (!db) return { accounts: [], total: null };
  const { data, error } = await db
    .from("site_followers")
    .select("accounts,synced_at")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw Error("Run migration 006 to enable follower sync.");
  return data || { accounts: [], total: null };
}

export async function youtubeConnection(action = "status") {
  if (!db)
    return {
      configured: false,
      connected: false,
      // Only a connected project knows its own address. Never guess one here.
      callback: null,
    };
  const { data, error } = await db.functions.invoke("youtube-connect", {
    body: { action },
  });
  if (error)
    throw Error(
      "YouTube connection unavailable. Check migration 013 and the function setup.",
    );
  return data;
}
