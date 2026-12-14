# MTMM account backend deployment

This folder contains the first production backend for store registration and chairperson access.

## What is included

- `schema.sql`: D1 tables for stores, users, store memberships, sessions and login throttling.
- `index.js`: Cloudflare Worker API for registration, login, session restore, logout and health checks.
- `../functions/api/[[path]].js`: Cloudflare Pages Function proxy. The website calls same-origin `/api/*`, allowing the browser to use a secure first-party session cookie.

## Deployment order

1. Open the `mtmm-production` D1 database in Cloudflare and open its SQL Console.
2. Copy the complete contents of `schema.sql` and execute it once. The statements use `IF NOT EXISTS`, so they can be safely run again.
3. Open Workers & Pages → `mtmm-api` → Edit code. Replace the editor contents with this folder's `index.js`, then Save and Deploy.
4. In the Worker settings, confirm the D1 binding is named `DB` and points to `mtmm-production`.
5. Add a plain-text Worker variable named `APP_ORIGIN` with the exact production Pages origin, currently expected to be `https://mtmm.pages.dev`. If Cloudflare assigned a different production hostname, use that exact origin instead.
6. Test the Worker directly at `https://mtmm-api.shadowgang811.workers.dev/api/health`. It should return JSON with `"database":"connected"`.
7. Ensure the Cloudflare Pages project `mtmm` is connected to GitHub repository `shadowgang811-hue/mtmm`, production branch `main`. The Pages deployment must include the root `functions` directory for the same-origin API proxy.

## Bindings and secrets

- Required binding: `DB` → D1 database `mtmm-production`.
- Required variable: `APP_ORIGIN` → the exact Pages production origin.
- No API token or manually supplied session secret is required for this first version. Session tokens are generated with Web Crypto, only their SHA-256 hashes are stored in D1, and the browser receives an HttpOnly, Secure cookie.

## API routes

- `GET /api/health`
- `POST /api/register`
- `POST /api/login`
- `GET /api/me`
- `POST /api/logout`

## Current scope and next work

Registration creates the store, chairperson user, chairperson membership and login session in one D1 batch. Passwords are PBKDF2-SHA-256 hashes, never stored in plain text. Login accepts the registered phone number or email.

Permanent store and profile photo storage is not included yet. The current photo previews remain temporary until an R2 bucket and protected upload endpoints are added. Committee, trader, instruction and activity records are also still preview-only and will be connected after chairperson authentication is verified.
