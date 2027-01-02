# MTMM production deployment

The production API is the Cloudflare Worker configured by `wrangler.toml`. Its entry point is `src/index.js`; do not deploy the legacy `index.js` file at the root of this folder.

## Services

- Cloudflare Pages project: `mtmm`, connected to `shadowgang811-hue/mtmm`, production branch `main`.
- Cloudflare Worker: `mtmm-api`.
- D1 database: `mtmm-production`, binding name `DB`.
- Private Backblaze B2 bucket: `mtmm-media-shadowgang811`.
- Pages API proxy: `functions/api/[[path]].js`, forwarding same-origin `/api/*` requests to the Worker.

## Deploy the marketplace API

From this directory:

```bash
npx wrangler d1 migrations list mtmm-production --remote
npx wrangler d1 migrations apply mtmm-production --remote
npx wrangler deploy
```

Apply migrations before deploying code that queries new marketplace ownership fields. Migration `0007_marketplace_account_ownership.sql` assigns every existing product and order line to its original seller account. Wrangler tracks applied migration names. The trader self-registration workflow requires `0008_trader_registration_requests.sql` and `0009_pending_trader_membership.sql`; apply both before deploying the updated Worker. Migration 0009 adds the pending membership state used to let a newly registered trader enter the marketplace while preventing product publishing until the chairperson approves them.

## Required Worker configuration

Confirm the D1 binding `DB` points to `mtmm-production`. Confirm these variables are configured:

- `APP_ORIGIN`: exact production Pages origin (currently `https://mtmm.pages.dev`).
- `B2_BUCKET_NAME`: `mtmm-media-shadowgang811`.
- `B2_ENDPOINT`: `https://s3.us-east-005.backblazeb2.com`.
- `B2_REGION`: `us-east-005`.

These must be Worker secrets, not committed to Git:

- `B2_KEY_ID`
- `B2_APPLICATION_KEY`

Existing MTMM Firebase project, user records and store memberships are unchanged. In Firebase Authentication, enable **Email/Password** and keep `mtmm.pages.dev` in the authorised domains list. Trader registration does not use Firebase SMS or Phone Authentication.

## Verify

1. Open the Pages production site and confirm the market loads.
2. Open `https://mtmm-api.shadowgang811.workers.dev/products`; it should return a JSON `products` array (empty is valid before sellers publish).
3. Register a test trader: confirm the chairperson email lookup reports a real store, re-enter the same phone number in the confirmation field, create the account and check the welcome page.
4. Confirm the new trader can enter the marketplace but sees the pending-approval message on Sell and cannot publish through the API.
5. Sign in as that store's chairperson, open Activity, approve the trader, and confirm the trader appears in the active trader list.
6. Sign in as the trader again and confirm Sell now opens product publishing.
7. From the chairperson dashboard, tap Market and confirm the full marketplace view returns.
8. Confirm a published product appears publicly, opens in product details and can be added to the basket.
9. Place a test order and confirm it appears in the store's Orders workspace.
10. Payment is not processed by MTMM; customers and stores arrange payment and delivery directly.

## Marketplace API routes

- `GET /products` — public active catalogue.
- `GET /products?mine=1` — authenticated listings owned by the signed-in seller account.
- `GET /profiles/store/:id` and `GET /profiles/user/:id` — public seller profile and that account's active listings.
- `POST /products` — publish a product.
- `POST /products/:id` — edit a product owned by the signed-in seller account.
- `POST /products/:id/archive` — archive a store product.
- `GET /products/:id/image` — serve a product photo from B2.
- `POST /orders` — record a customer order and reduce available stock.
- `GET /orders` — view orders containing products from the signed-in store.

The Pages site must include the root `functions` directory so browser requests to `/api/*` are proxied to the Worker.


## Trader self-registration flow

1. Trader enters full name, gender and email, or signs in with Google to fill the name and verified email.
2. Trader enters phone number twice and the chairperson's registered MTMM email. A password is required only when using email/password authentication; an authenticated Google session does not need a second password.
3. The API verifies the Firebase identity, checks the active chairperson/store, and reuses the existing MTMM user row when the email and Firebase UID match. It updates the submitted name, phone and gender on that account; it never stores passwords in D1.
4. The API creates or reuses the trader's pending store membership and records a pending `trader_registration_requests` entry. Exact retries return the existing pending request instead of creating duplicates. A trader can enter the marketplace while approval is pending.
5. The chairperson sees the request in the Activity tab and can approve or reject it. Approval changes the membership to `active`; rejection changes it to `suspended`.
6. The Worker enforces approval on product create, edit and archive routes. The Sell screen also explains the pending approval state to the trader.

Google authentication uses Firebase sign-in. Gender is selected by the trader because the standard Firebase Google profile does not reliably provide it. Re-entering the phone number checks that both entries match; it does not verify phone ownership. No SMS is sent.
