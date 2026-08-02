# Hide COD by Cart Total

A Shopify app that hides **Cash on Delivery** at checkout once the cart total goes above a threshold the merchant sets.

> **Status:** currently in review on the Shopify App Store.

---

## The problem

Cash on Delivery is useful for low-value orders in markets where customers expect it, but it gets expensive fast on large ones: refused parcels, failed deliveries, return shipping, and cash tied up for weeks. A lot of merchants want COD available under a certain order value and gone above it.

Shopify has no native setting for this. Payment method visibility based on cart value has to be enforced by a Shopify Function — hiding the option in the theme doesn't work, because it can be bypassed and it doesn't apply on accelerated checkouts.

## How it works

1. The merchant installs the app and creates a **payment customization**: a title and a cart-total threshold.
2. The configuration is stored as JSON in an app-owned metafield (`$app:payment-customization` / `function-configuration`) on the `PaymentCustomization` object — not in the app's own database.
3. At checkout, the Function runs on the `cart.payment-methods.transform.run` target. It reads the cart total and the metafield, and returns a `paymentMethodHide` operation when the total exceeds the threshold.

Because the rule runs as a Function, Shopify enforces it server-side. It cannot be bypassed from the browser and it applies on accelerated checkouts too.

## Architecture

| Piece | What it does |
|---|---|
| `extensions/payment-customization` | Shopify Function (TypeScript → WASM) on the `cart.payment-methods.transform.run` target. Reads the config metafield and hides COD. |
| `app/routes/app._index.tsx` | Lists existing payment customizations with their state and configured threshold. |
| `app/routes/app.payment-customization.$functionId.$id.tsx` | Create/edit form. Server-side validation, writes the config metafield through the Admin GraphQL API. |
| `app/routes/webhooks.compliance.tsx` | The three mandatory GDPR topics, HMAC-verified. |
| `app/routes/webhooks.app.uninstalled.tsx` | Session cleanup on uninstall. |
| `app/routes/privacy.tsx` | Public privacy policy, required for App Store listing. |
| `prisma/` | Session storage schema (PostgreSQL). |

## Tech stack

- **Runtime:** Node.js 20+, TypeScript
- **Framework:** React Router 7 (`@shopify/shopify-app-react-router`)
- **UI:** Polaris web components, App Bridge (embedded in Shopify Admin)
- **Function:** Shopify Functions, TypeScript compiled to WebAssembly, tested with Vitest
- **Data:** PostgreSQL via Prisma — session storage only
- **API:** Admin GraphQL API `2026-10`, Function API `2026-04`
- **Access scope:** `write_payment_customizations` (nothing else)
- **Hosting:** Render, automatic deploy on push to `main`

## Design decisions

A few choices in here are deliberate and worth calling out, since the obvious alternative is wrong in each case:

**A threshold of `0` is a valid configuration.** It means "hide COD on every order above zero". Both the Function and the admin loader guard with `=== null` rather than a falsy check, so a legitimate `0` isn't silently discarded.

**The Function fails open.** If the metafield is missing, empty, not valid JSON, or the wrong shape, `readThreshold` returns `null` and the Function returns `NO_CHANGES`. A misconfigured app must never break a merchant's checkout — worst case it does nothing.

**Configuration lives in a metafield, not in the app database.** Shopify already scopes the metafield to the `PaymentCustomization` object, so the Function can read it directly at checkout without a network call back to the app. The app database holds sessions and nothing else.

**Validation happens on the server.** The admin action re-validates title and threshold and returns `422` with field-level errors instead of trusting the client. The same defensive `JSON.parse` in a `try/catch` is applied on both the admin side and the Function side.

**`functionHandle` is only sent on create.** A payment customization's Function cannot be changed after creation, so the update mutation sends only `title`, `enabled` and `metafields`.

## Known limitations

Documented deliberately rather than discovered later:

- **COD is matched by payment method name.** The Function looks for a method whose name contains `cash on delivery`, so a gateway presenting the method under a localized name (`Contrassegno`, `Nachnahme`, `Contra reembolso`) will not be matched. Matching on gateway identity rather than display name is the fix.
- **Single currency.** The threshold is compared against `cart.cost.totalAmount.amount` with no currency conversion, so a store selling in multiple currencies applies the same numeric threshold to all of them.
- **No pagination on the list view.** The admin list fetches the first 50 payment customizations, which is well beyond what a store realistically has, but it is a cap.

## Running locally

Requires Node.js 20.19+ and the [Shopify CLI](https://shopify.dev/docs/api/shopify-cli).

```bash
npm install
npm run setup     # prisma generate && prisma migrate deploy
npm run dev       # shopify app dev
```

`npm run dev` handles the tunnel, environment variables and app installation on your development store.

Run the Function tests:

```bash
cd extensions/payment-customization
npm test
```

## Deployment

Deployed on Render as a web service. Required environment variables:

| Variable | Notes |
|---|---|
| `SHOPIFY_API_KEY` | From the Partner dashboard |
| `SHOPIFY_API_SECRET` | From the Partner dashboard — never committed |
| `SHOPIFY_APP_URL` | Public app URL |
| `DATABASE_URL` | PostgreSQL connection string |
| `NODE_ENV` | `production` |
| `SCOPES` | `write_payment_customizations` |

Build runs `npm run setup && npm run start`, so migrations are applied on every deploy. Pushing to `main` triggers a deploy automatically.

## Privacy and compliance

The app stores **no customer personal data**. The Function reads only the cart total; the configuration metafield holds a single number. The three mandatory compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) are implemented and HMAC-verified — requests with an invalid HMAC receive a `401`. Shop sessions are removed on `app/uninstalled`.

---

**Author:** Valerio Manca — [github.com/ValerioM21](https://github.com/ValerioM21) · [LinkedIn](https://www.linkedin.com/in/valerio-manca-2690882b7)
