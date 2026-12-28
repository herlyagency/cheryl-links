# Sandbox runbook: `cherylxxw-store-sandbox`

Sets up the print shop on the separate Free Supabase project **cherylxxw-store-sandbox** with a Stripe **sandbox**, and tests it end to end. No real money, no live keys, and the live site is not involved. Stop at the first check that doesn't match.

## Ground rules

- **Only ever target the sandbox.** The live site's project is `xsvtainakcubyoqlrmcy`. It must not appear in anything you run here.
- **Don't run `supabase link` or `supabase db push`** in this folder. Every command below names its project instead, so a later command can't pick up the wrong one.
- **Never set** `STRIPE_STORE_LIVE_KEY`, `STRIPE_STORE_LIVE_WEBHOOK_SECRET` or `GITHUB_DEPLOY_TOKEN` in this project. Without the first two, live orders are impossible here. The third could publish the live site.
- Paste secrets only into the Supabase dashboard. Keep them out of chat, Git, the terminal and any `VITE_` variable.
- The shipping price, country and tax settings in step 5 are **placeholders for testing**. They stay in the sandbox and decide nothing about the real shop.

## What it depends on

Run all 23 migrations, in order. The shop is 019–023, but it builds on the earlier ones:

| Needs                                                | From                                                   |
| ---------------------------------------------------- | ------------------------------------------------------ |
| `is_owner()`, page documents, `valid_destination()`  | 001                                                    |
| `take_budget()`, used to limit live checkouts        | 002, 005                                               |
| **Cron** switched on first                           | 003, and 015 reschedules its job                       |
| The final page rules, which 004–017 replace in turn  | 004, 006–014, 016, 017                                 |
| Products, then orders, stock, settings and donations | 019, 020                                               |
| Permission for the owner to save on a new project    | 021. Without it, saving fails with `permission denied` |
| Available copies for listed prints                   | 022                                                    |

Supabase provides Auth, Storage and the project's own keys. Only three functions are needed: `store-checkout`, `stripe-webhook` and `store-readiness`. **Don't deploy the others**: `deploy-now` can publish the live site and `share-preview` can fetch from it. The admin's YouTube, follower and force-update tools therefore report errors here. Ignore them.

## 1. Point the terminal at the sandbox

Copy the project ref from the sandbox's dashboard address, then:

```sh
cd ~/Developer/cheryl-links-store
export SANDBOX_REF='paste-the-sandbox-ref'
[[ "$SANDBOX_REF" =~ ^[a-z]{20}$ && "$SANDBOX_REF" != xsvtainakcubyoqlrmcy ]] && echo "OK: $SANDBOX_REF" || echo "STOP: wrong project"
```

## 2. Create the database

1. In the sandbox dashboard, turn on **Integrations → Cron**.
2. Copy all migrations as one all-or-nothing script:

   ```sh
   { echo 'begin;'; for f in supabase/migrations/*.sql; do cat "$f"; echo; done; echo 'commit;'; } | pbcopy
   ```

3. Confirm the dashboard says **cherylxxw-store-sandbox**, paste into **SQL Editor** and run it once. If it fails, nothing is kept. Fix the cause and run it again.
4. Run this check:

   <!-- check:database -->

   ```sql
   select
     (select mode from public.store_settings) as mode,
     (select count(*) from public.store_orders) as orders,
     (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity) as tables_without_rls,
     has_table_privilege('anon', 'public.store_orders', 'select') as visitors_read_orders,
     has_function_privilege('anon', 'public.reserve_store_order(uuid,uuid,boolean,text)', 'execute') as visitors_reserve,
     has_function_privilege('authenticated', 'public.validate_config(jsonb)', 'execute') as owner_can_save;
   ```

   Expected: `off`, `0`, `0`, `false`, `false`, `true`.

## 3. Create the owner

1. **Authentication → Users → Add user**: an email and a new strong password, with the email confirmed. Don't reuse the live admin's password.
2. In the Auth settings, turn **off** new signups.
3. In SQL Editor, with that email filled in:

   <!-- check:owner -->

   ```sql
   insert into public.site_owner (user_id)
   select id from auth.users where email = 'OWNER-EMAIL'
   returning user_id;
   ```

   Expected: exactly one row. No rows means the email doesn't match. There can only be one owner.

## 4. Connect the Stripe sandbox

Switch Stripe to the shop's **sandbox** and check the sandbox banner before each step.

1. **Tax settings:** add a head office address. Then add a registration for **one** US state, to test with. Sandbox settings are separate from live ones.
2. **Restricted key:** create one that starts with `rk_test_`, with these permissions and nothing else:
   - Checkout Sessions: **Write**
   - Charges: **Read**
   - Tax settings and registrations: **Read**
3. **Webhook endpoint** (Workbench → Webhooks), for events on your own account:
   - URL: `https://<SANDBOX_REF>.supabase.co/functions/v1/stripe-webhook`
   - API version: `2026-12-16.endive`
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `refund.updated`, `refund.failed`, `charge.dispute.created`
4. **Supabase → Edge Functions → Secrets**, in the sandbox project, add exactly these three:

   | Name                               | Value                                  |
   | ---------------------------------- | -------------------------------------- |
   | `STRIPE_STORE_TEST_KEY`            | the `rk_test_` key                     |
   | `STRIPE_STORE_TEST_WEBHOOK_SECRET` | the endpoint's `whsec_` signing secret |
   | `ALLOWED_ORIGINS`                  | `http://127.0.0.1:4173`                |

5. Sign in with `supabase login` if needed, then deploy the three functions:

   ```sh
   for f in store-checkout stripe-webhook store-readiness; do
     supabase functions deploy "$f" --remote="$SANDBOX_REF" --use-api --no-verify-jwt || break
   done
   ```

   `--use-api` builds them without Docker. `--no-verify-jwt` is intentional. Each function does its own check: Stripe's signature, or the owner's login.

6. Check that all three refuse strangers:

   ```sh
   api="https://$SANDBOX_REF.supabase.co/functions/v1"
   ask() { curl -s -o /dev/null -w "$1 %{http_code}\n" -X POST "$api/$1" -H 'content-type: application/json' "${@:3}" -d "$2"; }
   id=00000000-0000-4000-8000-000000000000
   ask stripe-webhook '{}'
   ask store-readiness '{"mode":"test"}'
   ask store-checkout "{\"product\":\"$id\",\"request_key\":\"$id\"}" -H 'origin: https://example.com'
   ask store-checkout "{\"product\":\"$id\",\"request_key\":\"$id\"}" -H 'origin: http://127.0.0.1:4173'
   ```

   Expected: `400`, `403`, `403`, `409`. A `503` from the webhook means its secret is missing or malformed.

## 5. Open the shop to yourself

1. Build the site against the sandbox. Use the **publishable** key (`sb_publishable_…`), which is public. Never use a secret key here.

   ```sh
   export VITE_SUPABASE_URL="https://$SANDBOX_REF.supabase.co"
   export VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_…'
   npm run build && npm run preview
   ```

2. Open `http://127.0.0.1:4173/admin/`, sign in as the owner and choose **Publish changes**. Leave images empty.
3. Stop the preview, save a copy of the page you just published, and start it again:

   <!-- check:page -->

   ```sh
   curl -fsS -X POST "$VITE_SUPABASE_URL/rest/v1/rpc/get_public_site" -H "apikey: $VITE_SUPABASE_PUBLISHABLE_KEY" \
     -H 'content-type: application/json' -d '{}' -o dist/site.json && npm run preview
   ```

   Buyers return to this page after paying, and `npm run dev` can't show it. Don't use `scripts/static-site.mjs` here: it needs the `share-preview` function, which falls back to an image on the live site.

4. In **Admin → Store → Shop settings**, enter the placeholders: Mode **Test**, ship to `US`, shipping `12`, sales tax **Added on top of the price**, tax code `txcd_99999999`, and tick the tax registration box. **Leave the support email, returns policy and charity name empty.** Save.
5. Choose **Check test setup**. Expected: key and webhook found, tax active, and the state you registered.
6. Add a product called `Sandbox poster`, $200, 3 copies, shown in the shop, no photo.

## 6. Test it

Buy from **Admin → Store → Test shop**. Use any future expiry date and any three-digit code.

| #   | Do this                                                               | Expect                                                                                              |
| --- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | Buy with `4242 4242 4242 4242` and an address in the registered state | $200 + $12 + tax. The return page turns to **Thank you**. The order is **Paid**, with 2 copies left |
| 2   | Look at the charity panel                                             | $20 under test orders and **$0** from real orders. No charity is named anywhere                     |
| 3   | In Stripe, open the endpoint's delivered event and **resend** it      | 200 with `duplicate`. Still one order and 2 copies                                                  |
| 4   | Buy with the declined card `4000 0000 0000 0002`                      | Stripe declines it. The order never becomes paid                                                    |
| 5   | From there, go back to the shop, then choose **Buy** again            | "Nothing was charged", then the **same** checkout, with one copy held                               |
| 6   | Leave that checkout open for about 35 minutes                         | The order expires and the copy returns, once                                                        |
| 7   | Buy with `4000 0025 0000 3155` and approve the bank check             | Paid                                                                                                |
| 8   | Buy with an address in a state you did **not** register               | Tax is **$0**. This is what a missing live registration would silently do                           |
| 9   | Mark order 1 as shipped with a tracking number                        | Shipped                                                                                             |
| 10  | In Stripe, refund half of order 1, then the rest                      | Its charity share drops to about $10, then $0. Copies don't change                                  |
| 11  | Set stock to 1 and buy it                                             | **Sold out**                                                                                        |
| 12  | Restock 1 and buy with the dispute card `4000 0000 0000 0259`         | The order shows a dispute and can't be marked as shipped                                            |
| 13  | Open `http://127.0.0.1:4173/` in a private window                     | No shop, no products, no prices                                                                     |

Then confirm that the unknown details still block real sales. This only reads:

<!-- check:live-blockers -->

```sql
select public.store_blockers(jsonb_populate_record(s, '{"mode":"live"}')) as still_missing_for_live
from public.store_settings s;
```

Expected: `{tax_confirmed,support_email,returns_policy}`.

Finally, look for trouble. Both numbers should be `0`:

<!-- check:health -->

```sql
select
  (select count(*) from public.store_orders where livemode) as live_orders,
  (select count(*) from public.store_orders where status = 'paid' and review <> '{}') as paid_needing_review;
```

In Stripe, the endpoint should show no failing deliveries. A `409` or `500` that later turns into a `200` is a normal retry.

## Undo

Use the first level that solves the problem. Each is safe to repeat.

1. **Stop new orders:** set Mode to **Off** and save, or run `update public.store_settings set mode = 'off';`. Open checkouts can still be paid and are still recorded.
2. **Disconnect Stripe:** wait 35 minutes for open checkouts to end, then disable the webhook endpoint, delete the two `STRIPE_STORE_TEST_` secrets and revoke the key in Stripe.
3. **Remove the functions:**

   ```sh
   for f in store-checkout stripe-webhook store-readiness; do supabase functions delete "$f" --remote="$SANDBOX_REF"; done
   ```

4. **Remove only the shop from the database.** This deletes test orders and settings. It stops, changing nothing, if there is a single live order. Products from 019 and the permissions from 021 stay, and 020 then 022 can be run again afterwards. Use a fresh sandbox to reinstall 023 because its product columns survive this cleanup.

   <!-- check:undo -->

   ```sql
   begin;
   do $$ begin
     if exists (select 1 from public.store_orders where livemode) then
       raise exception 'Live orders exist. Nothing was removed.';
     end if;
   end $$;
   drop function public.get_store(), public.get_store_order(uuid), public.store_charity(),
     public.set_store_shipment(uuid, boolean, text), public.clear_store_review(uuid),
     public.apply_store_charge(text, text, boolean, jsonb, timestamptz),
     public.apply_store_session(text, text, boolean, jsonb), public.fail_store_order(uuid),
     public.save_store_session(uuid, text, text), public.reserve_store_order(uuid, uuid, boolean, text),
     public.return_store_stock(uuid), public.store_mode(), public.store_blockers(public.store_settings);
   drop table public.store_events, public.store_orders, public.store_donations, public.store_settings;
   alter table public.store_products drop column price_cents, drop column stock, drop column listed,
     drop column description, drop column image_url;
   alter table public.site_drafts drop constraint draft_store_open_boolean;
   alter table public.site_published drop constraint published_store_open_boolean;
   commit;
   ```

5. **Start over:** delete the project in the dashboard, after reading its name twice.

Afterwards, on this computer, clear the sandbox build so it can't be mistaken for the real one. Git ignores both folders:

```sh
rm -rf dist dist-ssr; unset SANDBOX_REF VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY
```

A Free project with little activity over 7 days [is paused](https://supabase.com/docs/guides/platform/free-project-pausing). Restore it in the dashboard before testing again, and check Stripe for webhooks that failed in the meantime.
