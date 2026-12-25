# MTMM — Mubuulo Traders Mobile Market

MTMM connects customers, market traders and registered stores through a mobile-first marketplace.

## Marketplace

- Live product catalogue backed by the MTMM D1 database.
- Product photos stored in the configured private Backblaze B2 bucket and served through the Worker.
- Search, category filtering, store stalls, product details, saved products and basket.
- Checkout creates an order record in D1 and makes it visible in the relevant store's Orders workspace.
- Chairpersons and invited traders can publish, edit and archive products for their store.
- Product stock is checked when an order is placed and reduced by the ordered quantity.
- MTMM does not process payments. Customers and sellers arrange payment and delivery directly.

## Accounts and data

MTMM retains its own Firebase authentication, store membership, D1 database and Worker API. Marketplace products and orders are not stored in Tumya or in a browser database. The basket and saved products are kept locally on the current device.

## Deploy

The Pages website is deployed from the repository's `main` branch. The API Worker is configured in `worker/wrangler.toml` and uses `worker/src/index.js`.

Before deploying the new marketplace API, apply the pending D1 migration and deploy the Worker:

```bash
cd worker
npx wrangler d1 migrations apply mtmm-production --remote
npx wrangler deploy
```

Then allow Cloudflare Pages to publish the updated website from `main`.

See [worker/DEPLOY.md](worker/DEPLOY.md) for the deployment checklist.
