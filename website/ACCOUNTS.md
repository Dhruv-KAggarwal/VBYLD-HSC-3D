# Opening accounts and payments

The code is finished and off. It switches on by itself when the settings below
exist in Vercel. Until then the site says that accounts are not open, and the app
asks nobody to sign in. Plan on about an hour, plus the time Dodo Payments needs
to check your business.

**Before you charge anyone:** the "Must be settled" list in
[THIRD-PARTY.md](../THIRD-PARTY.md) is still open. Two parts of the 3D engines do
not allow commercial use yet.

## 1. Supabase: stores the accounts

1. Create a project at supabase.com.
2. Open **SQL Editor**, paste all of [supabase/schema.sql](supabase/schema.sql) and run it.
3. **Authentication, Sign In / Providers, Email:** keep **Confirm email** on. The
   student check depends on it: without it anyone could type someone else's
   university address.
4. **Authentication, URL Configuration:** set Site URL to your site's address and
   add `https://YOUR-SITE/account**` to the redirect URLs.
5. **Authentication, Emails:** connect your own mail sender. Supabase's built-in
   one sends only a few messages an hour.
6. **Project Settings, API Keys:** note the project URL, the publishable key and a
   secret key. The secret key opens the whole database; it goes into Vercel only.

## 2. Google sign-in

1. In Google Cloud Console, create a project and fill in the consent screen.
2. Create an **OAuth client ID** of type **Web application**. As redirect URI, use
   the callback address shown on Supabase's Google provider page.
3. Paste the client ID and secret into Supabase, **Providers, Google**.
4. Publish the consent screen, or only your test users can sign in.

## 3. Dodo Payments: takes the money

1. Create an account in test mode and make two subscription products, $20 a month
   and $100 a year. Note both product ids.
2. Create an API key.
3. Add a webhook to `https://YOUR-SITE/api/webhook`, choose every
   `subscription` event, and note its signing secret.

## 4. The app's licence key

In the project folder, run:

```
node tools/license-keys.mjs https://YOUR-SITE
```

It writes the site and the public key into `lib/account.config.json` and prints
`LICENSE_PRIVATE_KEY` once. Keep a copy somewhere safe. Anyone who has it can make
licences, and losing it signs out every installed copy.

## 5. Vercel settings

Set the project's root directory to `website`, then add these for Production:

| Name | Value |
|---|---|
| `SITE_URL` | `https://YOUR-SITE` |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable key |
| `SUPABASE_SECRET_KEY` | Secret key |
| `DODO_PAYMENTS_API_KEY` | API key |
| `DODO_PAYMENTS_WEBHOOK_SECRET` | Webhook signing secret |
| `DODO_PRODUCT_MONTH`, `DODO_PRODUCT_YEAR` | Product ids |
| `LICENSE_PRIVATE_KEY` | From step 4 |
| `STUDENT_DOMAINS` | Optional extra school domains, separated by commas |

Deploy again after any change: the pages read these while they are built.

## 6. Try it, then go live

1. Buy a plan with one of Dodo's test cards. `/account` should show Professional
   within a few seconds.
2. Build the app again, sign in from it, and check that it shows your plan.
3. Cancel through **Manage billing** and check that the end date appears.
   Then try **Delete account** on the same page. It asks for the email address
   and refuses while a subscription is still being charged.
4. Make live versions of the products, API key and webhook, put them into Vercel,
   and set `DODO_PAYMENTS_LIVE` to `1`.
5. When you want the app to need a plan, set `required` to `true` in
   `lib/account.config.json` and build it again. Finished models always open.

`npm test` in this folder checks all of this against stand-ins, without internet.
Read [the terms](src/pages/more.mjs), privacy and refund pages before you sell:
the 14-day refund is a suggestion, and none of them has been seen by a lawyer.
