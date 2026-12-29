# Site entry verification

The cheryl-site-entry Worker runs on the apex and www hostnames. It sends a Managed Turnstile challenge before loading the site. The site-entry token must pass Siteverify for cherylxxw.com with the site_entry action. A signed, Secure, HTTP-only pass lasts ten minutes. The page reload keeps the original URL, including the order return query and fragment. Checkout, analytics, sign-in and age checks retain their own independent verification.

## Release

1. Confirm the two route patterns in worker/wrangler.jsonc do not conflict with other Workers. Keep the existing DNS records proxied.
2. Generate 32 random bytes as lowercase hex for ENTRY_WORKER_KEY on the Worker. Pin only the SHA-256 fingerprint of that string in entry-check/index.ts. Set a second random ENTRY_PASS_KEY only on the Worker. Keep both out of frontend builds and source control. The entry-check function uses the existing Supabase TURNSTILE_SECRET_KEY. Its matching public widget key is in worker/entry.js.
3. Deploy only entry-check on Supabase with JWT verification disabled. The function checks the private service credential and validates the Turnstile token. Confirm that untrusted or missing credentials cannot pass.
4. Upload the Worker with both secrets present before attaching the routes. Check the first visit and reload on mobile and desktop, then check an order return URL without making a purchase.
5. To roll back, remove the two Worker routes before removing any secrets or functions. This restores normal GitHub Pages traffic.

## Limits

The same check applies to visitors from every source. Web clients without JavaScript or cookies cannot pass. Social previews, indexing and embedded browsers may be affected. A verification outage prevents new sessions. The Worker protects requests through these Cloudflare hosts only. GitHub Pages is a public origin and Supabase endpoints still require their own access controls. Keep the public snapshot free of private information.
