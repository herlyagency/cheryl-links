# Print shop preview

## What the owner can do

- Open **/admin → Store** and switch on **Coming Soon teaser**. The public page stays unchanged until **Publish changes**. The existing GitHub Pages export normally runs hourly and can reuse an older snapshot during an outage. See [static publishing](static-publishing.md). Switch off and publish again to hide it.
- **Save draft** saves the page switch for later. The public page and prerender require `profile.storeTeaser === true`. Missing settings keep the original layout. The print stack is CSS artwork. The teaser loads no product data, Stripe script or payment link.
- Use **Add product** to prepare a signed photo or poster. **Save product draft** writes its name, type and optional test price reference independently of the page. Edit or remove it here. Publishing never lists products. Changes do not write to Stripe.
- With no Supabase configuration, `pnpm dev` runs a local demo. The switch and demo products persist in that browser. Use sample data only. There is no login or provider access in this mode.

## Set up a test project

1. Follow the [Supabase setup](../README.md#1-configure-supabase), including the owner UUID. Apply [019_store.sql](../supabase/migrations/019_store.sql) once after 018. It adds boolean constraints to both site documents and an empty `store_products` table with owner-only row policies. No seed, public RPC change or backfill is required. The teaser and product editor work without a payment account.
2. For the optional provider check, create a **restricted test key** in a [Stripe sandbox](https://docs.stripe.com/keys) with **Read** access to **Products** and **Prices** only. Create any test products and fixed one-time prices in that sandbox. No card or payment details are needed.
3. Save the value as `STRIPE_TEST_RESTRICTED_KEY` in [Supabase Edge Function Secrets](https://supabase.com/docs/guides/functions/secrets). Keep it out of chat, Git, client settings, browser storage, and all `VITE_` variables. To disconnect, remove the secret and revoke the key in Stripe. Existing private draft references remain until edited.
4. Review the shared `ALLOWED_ORIGINS` setting in the test project. Include the exact admin origin, such as `http://127.0.0.1:5173` for local Vite, preserving existing allowed origins. Deploy only to the intended test project with `supabase functions deploy store-catalog --project-ref <test-project-ref>`. Like the existing owner endpoints, this uses `verify_jwt = false` in `supabase/config.toml` and checks the supplied bearer token via Auth and `is_owner()` inside the handler before looking up the secret.
5. Sign in as owner. Select **Check test connection**. Only a successful [Stripe Prices list](https://docs.stripe.com/api/prices/list) response with the expected sandbox shape verifies read access. The function accepts only `rk_test_` keys and requests the first 100 active one-time prices with [expanded products](https://docs.stripe.com/expand). It returns eligible product names and price IDs only. An empty list can still verify access. Pick a test price in a product draft after checking. No connection flag is saved. Check again after changing keys or catalog entries.

The database checks the reference format and uniqueness. A saved ID alone proves neither sandbox membership nor current availability. A future checkout must resolve approved items and validate the actual price, currency, stock and account on the server. Never accept a browser-supplied total or reuse test IDs for live orders.

## Why Stripe and what remains

This site already has owner authentication, Postgres and Edge Functions. For a few physical prints, Stripe adds a single read-only API call today and a path to an on-page wallet later. A [Shopify Storefront integration](https://shopify.dev/docs/storefronts/headless/building-with-the-storefront-api/cart/manage) would introduce a separate store, variants and cart workflow. Revisit that tradeoff if inventory and fulfillment operations grow.

There is **no** checkout, charge, order, inventory management, shipping, tax calculation or fulfillment in this phase. The read-only check cannot establish merchant eligibility. Before enabling sales:

- Confirm the business, products and site comply with [Stripe’s business restrictions](https://stripe.com/legal/restricted-businesses), including its rules on adult content. Complete merchant onboarding and verify payment method availability for the country and currency.
- For the shortest eligible flow, consider [Express Checkout Element](https://docs.stripe.com/elements/express-checkout-element) with server-created Checkout Sessions. Serve over HTTPS and register each domain and subdomain that displays the wallet in test and live environments. [Stripe-hosted Checkout](https://docs.stripe.com/apple-pay?platform=web) is a simpler alternative with automatic Apple Pay setup. Wallet availability depends on the device, browser or in-app context, region and eligible Wallet card. Provide a fallback and test on real devices.
- Collect contact and [shipping details](https://docs.stripe.com/api/checkout/sessions/create), limit destinations, quote rates and taxes, and show the final total. Buyers may have to choose or correct an address and must authorize payment. A single tap cannot be guaranteed. Verify signed payment events and implement [idempotent fulfillment](https://docs.stripe.com/checkout/fulfillment) before shipping.

## Local verification

Run `pnpm test` and `pnpm build`. The store tests use PGlite roles, the actual prerender component and stubbed Stripe responses. No credentials are required. In `pnpm dev`, compare `/` with the preview in `/admin`, save a draft, reload, publish on and off, and confirm private product names stay out of the public page. Check reduced motion and narrow screens.
