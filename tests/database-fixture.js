import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";

export const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const outsider = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

// What Supabase lets browser and server roles do with new tables and functions by default.
// "strict" is how projects are created since 2026: nothing usable without an explicit grant.
// "legacy" is how older projects, such as the live site's, were created: everything.
const defaults = {
  strict: `alter default privileges revoke execute on functions from public;
 alter default privileges in schema public grant truncate,references,trigger,maintain on tables to anon,authenticated,service_role;`,
  legacy: `alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
 alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
 alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;`,
};

export async function database(
  grants = process.env.SUPABASE_GRANTS || "strict",
) {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;
 ${defaults[grants]}
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
 create table storage.objects(id uuid,bucket_id text); alter table storage.objects enable row level security;
 grant usage on schema public,auth,storage to anon,authenticated,service_role;
 insert into auth.users values('${owner}'),('${outsider}');`);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(dir)).sort())
    if (file !== "003_retention.sql")
      await pg.exec(await readFile(new URL(file, dir), "utf8"));
  await pg.exec(`insert into public.site_owner(user_id) values('${owner}')`);
  return pg;
}
