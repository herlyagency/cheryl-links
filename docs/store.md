# Print shop

Signed posters and photos, sold through [Stripe Checkout](https://docs.stripe.com/payments/checkout) with Stripe Tax. The shop is **closed by default**. To try it without real money, use the [sandbox runbook](store-sandbox.md).

## Using it

Everything is in **/admin → Store**.

- **Coming Soon teaser** and **Shop on the public page** are part of the page, so they apply after **Publish changes**. Tap the glass to read the teaser. Prices, stock and shop settings apply as soon as they are saved.
- **Products** start at $200 for a poster. A product is for sale when it is shown in the shop, has copies left and has a photo. The gallery shows **Copies left to sell** from Admin, with active checkout holds already deducted. Visitors can tap **Buy now** to start checkout directly, or tap a print to see the full image, price, shipping and returns first. Without a photo, visitors see moving glass and can tap for the coming-soon message.
- **Orders** show the buyer, address, tax and charity share. An order marked for review can't be shipped until you clear it. The reasons are an unexpected amount, tax that Stripe didn't finish, a country you don't ship to, or a copy that was already sold.
- **Refund** in Stripe. The order and its charity share update by themselves. Copies don't, so restock by hand if the poster comes back.
- **Charity** adds up 10% of each poster's price, before tax and shipping, less refunds. It moves no money: record each donation after you make it. No charity is named until you enter one and switch it on.

With no Supabase configuration, `pnpm dev` runs a local demo in the browser. It can't take payments.

## Sizes and printing costs

Edit a print to set its physical size and private printing cost per copy in USD. Leave an unknown cost blank. Remove any dimensions from the description if they no longer apply. Save the first size, then choose **Add size** to copy the artwork into a private draft. Set the new size, price, cost and stock before listing it. Each size has independent stock.

Buyers see one gallery item per print and can switch sizes before checkout. New orders keep the selected size and the printing cost at checkout. The estimate in Orders covers paid, unshipped live orders in the latest 200 records and flags missing costs. It excludes shipping, tax and fees.

## What keeps it closed

`store_blockers()` in the database decides, and the admin shows the same list. Until it is empty, visitors see no shop and checkout refuses.

| Detail                                        | Test | Live |
| --------------------------------------------- | ---- | ---- |
| Mode chosen                                   | ✓    | ✓    |
| Countries, shipping price                     | ✓    | ✓    |
| Tax added or included, Stripe tax code        | ✓    | ✓    |
| Tax registrations confirmed **for that mode** | ✓    | ✓    |
| Support email, returns policy                 |      | ✓    |

Checkout also refuses without that mode's Stripe key **and** webhook secret, because a payment without a working webhook would never be recorded. The test shop is visible to the signed-in owner only.

## How a purchase works

1. The browser sends a product ID. The database takes one copy, fixes the price, shipping and charity share, and `store-checkout` opens Stripe's page. Repeating a request returns the same checkout.
2. The copy is held for 35 minutes. If the buyer leaves, it goes back on sale.
3. Stripe calls `stripe-webhook`. The function checks the signature, asks Stripe for the current state and records it once, however often the event arrives.
4. The return page reads the order from the database. It never treats the address in the browser as proof of payment.

Orders can't be written from a browser. Buyer details are readable by the owner only, and not even the Edge Functions' own role can read them directly.

## Setup

1. Apply migrations 019–023 in order.
2. Deploy `store-checkout`, `stripe-webhook` and `store-readiness` with `--no-verify-jwt`. Each checks its own callers.
3. Add these Edge Function secrets. Test and live never share a name, so they can't be mixed up.

   | Secret                                    | Value                                                                                                                                |
   | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
   | `STRIPE_STORE_LIVE_KEY`                   | Restricted key, `rk_live_`: Checkout Sessions write, Charges read, Tax settings and registrations read. Full-access keys are refused |
   | `STRIPE_STORE_LIVE_WEBHOOK_SECRET`        | The live endpoint's `whsec_` secret                                                                                                  |
   | `STRIPE_STORE_TEST_KEY`                   | The same, `rk_test_`, for a sandbox                                                                                                  |
   | `STRIPE_STORE_TEST_WEBHOOK_SECRET`        | The sandbox endpoint's `whsec_` secret                                                                                               |
   | `TURNSTILE_SECRET_KEY`, `ALLOWED_ORIGINS` | Already used by analytics. Live checkout needs both                                                                                  |

4. Create the webhook endpoint as in the [runbook](store-sandbox.md#4-connect-the-stripe-sandbox), with the same eight events and API version.

The older `store-catalog` function and `STRIPE_TEST_RESTRICTED_KEY` only list sandbox prices for reference. The shop doesn't use them.

## Before going live

- [ ] The whole sandbox runbook passes.
- [ ] Stripe has activated the account and approved this business. Ask Stripe whether the site's 18+ links matter: its [rules](https://stripe.com/legal/restricted-businesses) prohibit selling adult content but don't cover linking to it.
- [ ] A tax advisor has confirmed the tax code, and every place you must collect tax is registered in Stripe's **live** mode. Stripe collects **$0** anywhere else, without a warning.
- [ ] Countries, shipping price, support email, returns policy, number of copies and photos are real.
- [ ] If the charity is mentioned: it has agreed, and the rules on advertising donations from sales have been checked. Some US states regulate them.
- [ ] One real order has been placed, received by the webhook and refunded.

## Tests

`pnpm test` runs the real migrations and functions with a stand-in for Stripe. No credentials or network are needed. It uses the strict permissions of new Supabase projects. To repeat it with those of older projects, such as the live one, run `SUPABASE_GRANTS=legacy pnpm test`.
