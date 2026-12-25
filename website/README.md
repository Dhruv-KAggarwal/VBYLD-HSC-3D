# Skyforge website

Run `npm install` once, then `node build.mjs` writes the finished site to `public/`.

Accounts and payments: [ACCOUNTS.md](ACCOUNTS.md). `npm test` checks them.

- `src/pages/` holds the pages, `src/facts.mjs` every price and measured number.
- `static/` is copied as it is. `static/scene.js` draws the 3D campus on the home page.
- `tools/make-scene.mjs` packs a project's light model for that scene; `tools/make-pick.mjs` draws the one-click outline.
- Set `SITE_URL` to the real address so search engines get the right links. On Vercel the production address is used if it is not set.
- `/download/latest` leads to the newest GitHub release and works once `Skyforge-Setup.exe` is attached to one.
