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

Apply migrations before deploying code that queries new marketplace ownership fields. Migration `0007_marketplace_account_ownership.sql` assigns every existing product and order line to its original seller account. Wrangler tracks applied migration names. The trader self-registration workflow also requires `0008_trader_registration_requests.sql`; apply it before deploying the updated Worker.

## Required Worker configuration

Confirm the D1 binding `DB` points to `mtmm-production`. Confirm these variables are configured:

- `APP_ORIGIN`: exact production Pages origin (currently `https://mtmm.pages.dev`).
- `B2_BUCKET_NAME`: `mtmm-media-shadowgang811`.
- `B2_ENDPOINT`: `https://s3.us-east-005.backblazeb2.com`.
- `B2_REGION`: `us-east-005`.

These must be Worker secrets, not committed to Git:

- `B2_KEY_ID`
- `B2_APPLICATION_KEY`

Existing MTMM Firebase project, user records and store memberships are unchanged. In Firebase Authentication, enable the **Phone** sign-in provider and keep `mtmm.pages.dev` in the authorised domains list; the trader registration page uses Firebase phone verification before it submits a store-membership request.

## Verify

1. Open the Pages production site and confirm the market loads.
2. Open `https://mtmm-api.shadowgang811.workers.dev/products`; it should return a JSON `products` array (empty is valid before sellers publish).
3. Sign in as an active trader or chairperson and publish a test product with a photo.
4. Confirm the product appears publicly, opens in product details and can be added to the basket.
5. Place a test order and confirm it appears in the store's Orders workspace.
6. Payment is not processed by MTMM; customers and stores arrange payment and delivery directly.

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
