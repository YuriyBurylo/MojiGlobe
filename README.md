# MojiGlobe v0.7.0

## Legal documents

The public offer is available at `/terms` and the privacy policy at `/privacy`, in Ukrainian, with the provider's contact details. Both pages support anonymous GET and HEAD requests. The homepage, account dialog, AI Studio and public collection/business pages link to the legal information. These pages do not activate payments or change the configured AI provider.

The legal HTML in `public/legal/` is included in the Vercel deployment. Keep its revision date, privacy practices and provider details aligned with the service when changing integrations, retention or payment features.

## Run locally

With Node.js 22.13 or newer, run `npm ci`, then `npm start` in this directory. Open [MojiGlobe locally](http://localhost:3000). The default is a loopback-only demo with sample generation and simulated purchases. PNG and WebP processing use the bundled sharp binaries. Before upgrading an existing installation, back up the configured `DATA_DIR` and stop the previous process. Run `npm test` to verify the application.

### Local acceptance

Run `npm run preview:local` for an isolated [loopback demo](http://127.0.0.1:3160). It uses its own SQLite and image files in `data-local-preview`, sample generation and simulated purchases. To choose another port, set `PREVIEW_PORT`.

Run `npm run test:browser` with Chrome installed. The test launches a disposable loopback HTTPS proxy and captures mail in a test inbox. It covers desktop and mobile browsing, email verification, password recovery, credit balances, generation and exports, WhatsApp transfer, administrator MFA, catalog import and rollback, and SQLite backup. Set `ACCEPTANCE_BROWSER_PATH` to use a specific installed Chromium executable. For the PostgreSQL run, set `ACCEPTANCE_DATABASE_URL` to an empty local database named `mojiglobe_acceptance_*` and `PG_DUMP_PATH` to a compatible executable to include the backup check. The browser test and the interactive demo use separate data.

### Cloudflare Workers AI

For a local FLUX.2 Klein 4B trial, set these values in `.env` and run `npm start`. Create the credentials from the Workers AI dashboard. [Cloudflare setup guide](https://developers.cloudflare.com/workers-ai/get-started/rest-api/#1-get-api-token-and-account-id)

```dotenv
HOST=127.0.0.1
DEMO_MODE=0
PAYMENT_MODE=disabled
DATA_DIR=./data-local-cloudflare
IMAGE_PROVIDER=cloudflare
CLOUDFLARE_ACCOUNT_ID=YOUR_ACCOUNT_ID
CLOUDFLARE_API_TOKEN=YOUR_WORKERS_AI_TOKEN
LIVE_DAILY_IMAGE_LIMIT=20
```

Cloudflare generates the artwork. The server removes solid backgrounds locally and exports transparent 512×512 PNGs. Expression packs use the first sticker as a reference for the other three. Without an OpenAI key, Cloudflare Clef-omni checks prompts and images using the same Workers AI token and quota. Evaluate moderation on representative prompts and images before a public release. [Clef-omni](https://developers.cloudflare.com/workers-ai/models/clef-omni/) · [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

For a four-sticker trial, register an administrator account and a separate test account. Run `npm run admin -- grant admin@example.test` with your administrator email, sign back in, then add credits to the test account under **Admin → Users**.

## Vercel and Neon

Import the GitHub repository into Vercel and use Node.js 22 or newer. The Node entry point is `server.mjs`. The deployment runs in Frankfurt (`fra1`). Connect a Neon database in the same region and set the pooled `DATABASE_URL` in the Vercel environment. Use separate Neon branches for Preview and Production.

Set `DEMO_MODE=0`, `PAYMENT_MODE=disabled` and `SECURE_COOKIE=1` for the first preview. To enable Cloudflare generation, set `IMAGE_PROVIDER=cloudflare` and add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as server-side environment variables. Deployments initialize their database schema on startup. Vercel deployments store generated PNGs and their metadata together in Postgres. A clean Neon branch starts with an empty account database.

Keep Vercel Authentication enabled for private previews. Published downloads and admin uploads are subject to Vercel's request and response size limits. [Vercel deployment protection](https://vercel.com/docs/deployment-protection) · [Vercel Functions limits](https://vercel.com/docs/functions/limitations)

## Catalog and administration

The catalog contains 1,000 stickers in 21 collections. The 840 added designs have editable SVGs and localized names. To recreate the compiled PNGs and WebP previews, run `node tools/expand-characters.mjs`. Commercial use still requires a review of the individual artwork and included attributions.

Open **Admin → Catalog → Bulk import**. Drop PNG, WebP or ZIP files, then choose a collection, layout and background tolerance. Check the preview, review similar images, edit names and access per sticker, and explicitly publish the selected items. Reverting an import withdraws the batch from catalog and downloads. The sticker list also supports changing collection, visibility, access or names in bulk. **Dashboard → Administrator test credits** is available in demo only. Customers can see credit history in **Account settings**. Interrupted jobs restore their reservation once and leave existing provider charges for reconciliation.

## Messenger setup

- For personal Telegram publishing, set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` and a random `TELEGRAM_WEBHOOK_SECRET` of 32–256 URL-safe characters. Register the bot webhook to the HTTPS site’s `/api/telegram/webhook` with that same `secret_token`. A user opens the bot, enters its code on the site and publishes selected catalog or personal stickers. To enable the separate administrator publishing flow, also set `TELEGRAM_STICKER_OWNER_ID`. [Telegram Bot API](https://core.telegram.org/bots/api#setwebhook)
- To install a WhatsApp pack, choose **Add to WhatsApp** in the messenger dialog for a collection or expression pack. Paste its 10-minute transfer link into the MojiGlobe companion app and confirm installation. The website must have an HTTPS `PUBLIC_BASE_URL`. For Android, open `mobile/android` in Android Studio or build with Gradle 9.6, JDK 17 and Android SDK 36. For iOS, use XcodeGen in `mobile/ios`, open the generated project in Xcode and choose a signing team. Validate both builds with WhatsApp on physical devices before distribution. [WhatsApp Android integration](https://github.com/WhatsApp/stickers/blob/main/Android/README.md) · [WhatsApp iOS integration](https://github.com/WhatsApp/stickers/blob/main/iOS/README.md)
- The administrator can upload individual Free stickers to a configured Discord guild after the bot is granted `CREATE_GUILD_EXPRESSIONS`. Set `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID`. WhatsApp Business keeps its separate send flow. Slack and Twitch have formatted exports with platform-specific installation instructions. [Discord emoji API](https://docs.discord.com/developers/resources/emoji#create-guild-emoji)
- Users can share a personal pack for seven days or immediately revoke its link. Resharing rotates the link.

## Database, accounts and backups

Use SQLite by default or set `DATABASE_URL` to a PostgreSQL connection string. Keep `DATA_DIR` on a persistent disk for generated files. To migrate an existing stopped installation, keep the same demo/live mode and `DATA_DIR`, set `DATABASE_URL` to an empty application database, then run `npm run migrate:postgres`. Source data stays available for rollback. Existing users sign in again. Run `npm start` after migration and verify catalog, account and generation workflows. The server uses one database connection and synchronous queries, so host PostgreSQL near the application process.

Set `BACKUP_DIR` outside `DATA_DIR` for an automatic daily snapshot. Run `npm run backup` on demand. A snapshot contains the database and referenced image files. PostgreSQL backups require a compatible `pg_dump` on PATH or `PG_DUMP_PATH`. Store the backup and encryption key separately and verify restore before go-live.

To enable account email, configure `SMTP_URL`, `MAIL_FROM` and an HTTPS `PUBLIC_BASE_URL`. Set `REQUIRE_VERIFIED_EMAIL=1` in a public environment. Generate a key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and store it privately as `MFA_ENCRYPTION_KEY`. Enroll an authenticator from **Account settings**, then use `REQUIRE_ADMIN_MFA=1` to require it. Keep the same key across restarts and migrations. Self-service deletion removes account and generated content while financial records stay available for accounting. Security events are emitted as structured server logs.

The release still requires an HTTPS deployment, validation with approved live provider accounts, signed mobile builds and an independent security and content review before commercial launch. Future growth targets from the plan are 2,500 and 5,000 stickers.

## Earlier release notes

The notes below describe previous releases.

## Real AI (optional, not live-tested)
Copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell; `cp .env.example .env` on Linux/macOS). Set:

```dotenv
HOST=127.0.0.1
PORT=3000
DEMO_MODE=0
OPENAI_API_KEY=YOUR_OWN_KEY
IMAGE_MODEL=gpt-image-2.5-flare
IMAGE_QUALITY=medium
LIVE_DAILY_IMAGE_LIMIT=20
```

Set a separate `DATA_DIR` for live testing if you already created demo accounts. Keep the API key private, never in the browser or a source-control repository. Use a dedicated provider project with billing alerts and an appropriate budget. Start with a single request; provider access and billing must be enabled. OpenAI API usage incurs real costs. Live payment setup is separate; see below. Current reference: https://developers.openai.com/api/reference/resources/images/methods/generate .

The server moderates each prompt and requests transparent PNG from the Images API. It verifies the format, checks for meaningful transparency, trims empty margins, centers the subject on a 512px transparent canvas and stores the result privately. It rejects opaque live outputs rather than claiming to remove complex backgrounds. The decoder is intentionally limited to 8-bit non-interlaced PNGs and nearest-neighbor resampling. Four-image packs send four individual requests, not a single sheet; consistent character identity is not guaranteed. One credit per image; packs reserve four credits and refund the whole reservation on handled failure. Partial outputs are discarded on handled failure; provider charges may still occur. A rolling 24-hour global cap counts all reserved live images, even failed requests. It is an image-count guard, not a guaranteed dollar cap. Pending jobs after a crash require manual reconciliation; never automatically retry paid requests. Demo returns existing catalog samples, not generated artwork; legacy opaque samples may retain their original backgrounds. 

## v0.2.1 cultural expansion
Eight new themes: Japanese, African (regional sampler), American (USA), British, French, German, Italian and Spanish. Each includes six original editable vector pilots (four free, two premium). All 48 have transparent 512px PNG assets, searchable catalog previews, AI Studio theme selection and collection ZIPs. The African theme is a starter sampler, not a representation of all African cultures; cultural review and country-level expansion are recommended. The American theme refers to the United States.

To upgrade from v0.2, stop the old server and back up/copy its data directory to the new folder; no database schema changes were made in this catalog release.

## Content and exports
160 entries / 21 themes; 127 free, 33 premium; India 26 entries (16 original vector pilots and 10 Noto samples). v0.2 original vector pilots: Holi color bowls, dosa, Pongal pot, Onam flower carpet, Eid moon and lantern, Navratri dandiya, biryani, lassi, wedding garland, tabla, Ukrainian sunflower, Georgian khinkali, Armenian pomegranate and Chinese lantern. Editable SVG source for the 62 v0.2/v0.2.1 pilots is in `artwork/`; transparent PNGs in `assets/`. Cultural review is still required. 16 recovered MitzvaPop crops remain light-background assets. Nonexclusive Noto samples remain free (see included licenses); original art and rights must be reviewed before commercial launch.

Free collection ZIPs are accessible without sign-in; complete collection ZIPs require premium entitlement. Personal generated PNGs and pack ZIPs are owner-only. ZIPs include 512px PNGs for new/generated artwork; older catalog assets may differ in native quality. These are general-purpose image packs, not automatic imports into third-party messengers. Catalog ZIPs carry Noto notices. Premium now expires automatically after the purchased term. No automatic renewal.

## Before public launch
- Complete live provider test with budget cap, improved resampling, image-output moderation and consistent-character reference-image workflows.
- Add verified emails, password recovery, durable abuse limits, account deletion, admin dashboard, crash reconciliation, monitoring, backups and complete security review.
- Move to PostgreSQL/object storage as appropriate; private HTTPS deployment and testing.
- Verify the implemented LiqPay adapter with approved merchant credentials over HTTPS; confirm settlements, tax handling, refunds and reconciliation. Never use demo mode in production.
- Build localized collection pages, SEO, analytics, platform-specific sticker exports and reviewed legal policies; private beta and commercial validation.

This is a local development release. No live API key, actual provider billing, live merchant credentials, or public deployment has been supplied or verified.


## v0.3 — Payment workflow
Default local demo: `DEMO_MODE=1`, `PAYMENT_MODE=demo` (or unset). No money changes hands. The same purchase UI and history use simulated orders. Demo and live databases are isolated: an existing demo database cannot be started in live mode. Upgrading a legacy demo database converts previous indefinite demo Premium to a 30-day pass; old simulated orders remain in the legacy `orders` table, not the new purchase history. Back up the data directory before migration.

Nine one-time SKUs: 30-day and 365-day Premium, 10/25/50/100/250-credit packs, AI Plus and Creator Pro 30-day bundles. Credits in bundles are granted once per purchase, not recurring monthly. Creator Pro does not yet grant a distinct commercial license. Displayed UAH prices are illustrative fixed prices in `payments.mjs`, not FX conversions. Set and review actual pricing before going live; all checkout amounts are server-controlled and frozen in the database when the order is created.

### Live merchant configuration (NOT VERIFIED WITH LIQPAY)
After merchant approval and a private HTTPS deployment, configure a **fresh** database and:

```dotenv
DEMO_MODE=0
PAYMENT_MODE=liqpay
DATA_DIR=./data-live
PUBLIC_BASE_URL=https://YOUR-APP-DOMAIN
SECURE_COOKIE=1
LIQPAY_PUBLIC_KEY=YOUR_PUBLIC_KEY
LIQPAY_PRIVATE_KEY=YOUR_PRIVATE_KEY
OPENAI_API_KEY=YOUR_OWN_KEY
```
Do not expose `.env`, keys, or the database. Terminate HTTPS at a trusted reverse proxy; preserve Host. Set PUBLIC_BASE_URL to the exact HTTPS origin, no trailing slash. Checkout posts version 7 `data` and SHA3-256 `signature` to `https://www.liqpay.ua/api/3/checkout`; callbacks arrive at `/api/payments/liqpay/callback` as URL-encoded form data. The browser return redirects to purchase history and never confirms payment. Only a valid signed callback with matching merchant, order, amount, currency and payment ID can grant access. Pending, failed, unsigned, or mismatched callbacks cannot grant access. Success replays and repeated provider IDs cannot grant twice. Renewal extends from the later of current expiry and now. Production checkout uses real UAH payments; the bank controls conversion for foreign cards. Do not test using real money without explicit authorization. The HTTP tests use fake credentials and locally generated notifications, never contact LiqPay. `PAYMENT_MODE=disabled` enables live AI without checkout.

Official documentation: https://www.liqpay.ua/doc/api/internet_acquiring/checkout and https://www.liqpay.ua/doc/api/callback . Confirm API version/signature and callback payload against your approved merchant configuration before launch. No actual external provider transaction or status request has been tested. Sandbox mode is not implemented. Pending orders require manual reconciliation against the merchant dashboard; the Refresh button fetches only local status. Signed reversal/refund notifications matching the original order amount are flagged for review; partial refunds, chargebacks, cancellation, credit clawback, accounting and fiscal receipts need manual handling or future implementation. Do not rely on this prototype for unattended production payment operations.

### Sales report
Run `npm run sales` against the configured database after starting the app. It groups gross order totals by payment mode, currency and status, and lists up to 100 pending live/review orders. Demo revenue is not real; paid gross totals exclude fees and taxes and are not bank settlement records. No browser admin dashboard yet.

## v0.4 — administration and languages

- Public and administrator interfaces support English, Ukrainian and Russian. The language selector stores the preference locally and reloads the page. Built-in collection and sticker names are localized; newly uploaded names and user prompts remain authored content. Some technical errors and source attributions may remain in English.
- Register an account normally first, then run `npm run admin -- grant owner@example.com` in the same directory/environment as the server. This revokes existing sessions; sign in again and use the Admin link or `/admin`. To remove the role use `npm run admin -- revoke owner@example.com`. Never expose the CLI or database to website users. Use a dedicated owner account with a strong password.
- The dashboard covers users, collections, stickers, payment totals and recent transactions, product prices, reports and the audit log. Admin changes are stored in SQLite and survive restarts. All prices are integer UAH and apply to new orders; old orders retain their amount.
- Upload transparent PNG or WebP (up to 4 MB in the browser). The browser converts WebP to PNG, and the server validates and normalizes the PNG. Edit metadata, move a sticker to another collection, toggle free/premium, or hide it from the public catalog. Hiding is reversible. Uploaded art must be authorized for redistribution.
- Customers can report catalog items after signing in. Administrators can resolve or dismiss reports and hide the reported artwork. This is a manual review queue, not full automated moderation.
- User adjustments require a reason; changing Premium days sets expiry from now (0 removes the pass), and leaving blank preserves expiry. Suspension invalidates sessions. Administrator accounts cannot be modified via the customer management form.
- Dashboard and APIs are restricted to explicit admin roles. Mutations are audited and JSON same-origin checks are enforced. Recent lists are capped (users 500, payments/reports/audit 250); pagination, MFA, production security audit, email verification and automatic refunds remain future work. Live AI and LiqPay still require credentials and real-provider testing.
- Back up `DATA_DIR` securely (including the SQLite database and generated images). Use a consistent SQLite backup or stop the server before copying data. The source ZIP contains no customer data or credentials.

## v0.5 — messenger export and sharing

The existing 21 collections, 160 images, English/Ukrainian/Russian localization, admin, AI and payment workflows are retained. Select **Messenger export** on a catalog item, collection, generated image or expression pack. The server creates a ZIP with static images, a manifest, localized import instructions and license notices. No account linking, bot publishing, direct installation, animated exports, or native WhatsApp companion app is included.

| Preset | Output | Limit used |
|---|---|---|
| Telegram sticker | 512×512 WebP | 512,000 bytes |
| Telegram custom emoji | 100×100 WebP | 64,000 bytes (conservative target) |
| WhatsApp | 512×512 WebP; 96×96 PNG tray icon | 100,000 bytes/sticker, 50,000 bytes/icon |
| Discord | 128×128 PNG | 255,000 bytes |
| Slack | 128×128 PNG | 127,000 bytes |
| Twitch | 28×28, 56×56, 112×112 PNG | 1,000,000 bytes/file |

### WebP encoder installation
For Windows, install ImageMagick 7 from https://imagemagick.org/script/download.php (enable adding to PATH and WebP support). Restart PowerShell; run `magick -version` and `magick -list format` to check WEBP. On macOS, `brew install imagemagick`. On Debian/Ubuntu, `sudo apt-get install imagemagick`; if only ImageMagick 6 is available, set `MAGICK_PATH=/usr/bin/convert` in `.env`. Dockerfile now installs ImageMagick. If the encoder is unavailable, PNG exports and all previous functionality remain available; WebP exports return a clear error. Conversion uses fixed CLI arguments, bounded resources and a normalized PNG as input; no user-controlled paths or shell commands.

### Upgrade from v0.4
Stop v0.4, back up the old data directory (including the database and image files), then copy it to the v0.5 directory or keep the same configured DATA_DIR. No schema changes are needed for exports. Keep demo/live data isolated. Do not run two versions using the same data directory simultaneously.

### Sharing and access
Select a collection, then **Share collection**; it copies a link such as `https://your-domain.example/?collection=indian#browse`. A link on localhost is only useful locally. A link does not transfer paid entitlements. Only public catalog collections can be shared; private creations remain private.

Premium access is checked before converting individual items or full collections. Free collection exports omit Premium files. Owners alone may export their generated images and packs. Collection exports use pages of up to 30 stickers, allowing future large collections to be split. A WhatsApp batch needs 3–30 images; one or two stickers are labeled as individual exports, not a complete pack. The manifest is an MojiGlobe metadata file, not an importable native WhatsApp `contents.json`. ZIPs must be extracted. Telegram ZIP exports can be uploaded manually. Discord, Slack, and Twitch uploads require permissions or eligibility. Opaque legacy art can retain its original background inside the transparent padding. Noto artwork remains subject to its license.

Export endpoints are limited to 12 requests per IP per minute and two concurrent export jobs per server process. On shared proxies, configure proper gateway rate limiting before production. Conversion progressively reduces WebP quality if necessary and rejects images that still exceed the size limit. All legacy live provider, production security, cultural review and compliance limitations remain.

References: https://core.telegram.org/stickers ; https://core.telegram.org/api/stickers ; https://github.com/WhatsApp/stickers/blob/main/Android/README.md ; https://support.discord.com/hc/en-us/articles/360041139231-How-to-Add-Emojis-on-Discord ; https://slack.com/help/articles/206870177-Add-custom-emoji-and-aliases-to-your-workspace ; https://help.twitch.tv/s/article/emote-guidelines?language=en_US .


### Bulk catalog import

Open **Admin → Catalog → Bulk import**. Choose the destination collection and Free or Premium access. Select multiple PNG/WebP files or ZIP archives. Image files in ZIP folders go into the selected collection, with names taken from their filenames. Limits are 4 MiB per image, 24 MiB per upload, and 120 stickers per batch. The import report lists duplicate matches and skipped images.

Use **Auto-split sheets** for sheets with clear gutters, or **Split a grid** for a fixed row and column layout. Solid backgrounds connected to the edges are removed by default. Turn that option off to preserve the original background. Imported stickers get 128 × 128 PNG thumbnails and normalized 512 × 512 PNG artwork. Duplicate detection compares normalized image pixels across the catalog and within the batch. In **Stickers**, use the checkboxes and **Set Free** or **Set Premium** to change access for multiple items at once.

### Direct messenger publishing

- **Telegram** uses `TELEGRAM_BOT_TOKEN` and `TELEGRAM_STICKER_OWNER_ID` from the server environment. The configured owner should start the bot first. Select 1–50 visible Free stickers, choose a title and emoji, and publish a sticker or custom emoji pack. MojiGlobe returns the install link. [Telegram Bot API](https://core.telegram.org/bots/api#createnewstickerset)
- **WhatsApp Business** uses `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and a supported `WHATSAPP_GRAPH_API_VERSION` from Meta. Select one visible sticker and enter the recipient's international number for an active WhatsApp Business conversation. The Cloud API sends the sticker as a message. To add packs to the WhatsApp sticker tray, use a compatible native app with the ZIP export. [WhatsApp Cloud API](https://www.postman.com/meta/whatsapp-business-platform/request/xc7ousg/send-sticker-message-by-id) · [WhatsApp native sticker packs](https://github.com/WhatsApp/stickers/blob/main/Android/README.md)

Restart the server after configuring credentials. Both actions require an administrator account.

## v0.6 — Marketing and growth

Upgrade by keeping your existing `DATA_DIR` and running the new server (back up SQLite and image files first; keep demo/live directories separate). Growth tables are created automatically. No new package dependencies.

### SEO and discovery
- 21 collections × 3 languages = 63 server-rendered collection landing pages, plus 3 collection directories and 3 business pages (69 sitemap URLs at the initial catalog size). Newly created admin collections appear dynamically.
- `/en/collections/indian`, `/uk/collections/japanese`, `/ru/collections/french` are examples. Each page has crawlable visible content, localized titles/descriptions, canonical and hreflang links when an HTTPS `PUBLIC_BASE_URL` is configured, Open Graph metadata and a free sticker sharing image where available. New user-authored collection text remains in its original language. The directory provides real HTML links to each collection.
- `/sitemap.xml` requires a valid HTTPS `PUBLIC_BASE_URL` (no trailing slash). `/robots.txt` advertises the sitemap only when `DEMO_MODE=0` and `SEO_INDEXING=1`. Default is `noindex` (including demo); this is not authentication. Keep prelaunch environments private using network/access controls. Public SEO URLs should be tested with Search Console before launch. No submission/indexing has been performed.
- Homepage features a rotating selection by calendar month, not a verified holiday calendar. Collection share links now point to language-specific landing pages; existing `?collection=` links remain supported.

### Referrals
A signed-in customer can copy their link from Purchase history. New registrants can be attributed to a valid inviter code at registration. Both receive 3 AI credits after the new customer’s first successfully paid order (demo purchases only in demo data); duplicate callbacks cannot repeat the reward. Maximum 20 rewarded referrals per inviter. No signup-only reward. Fraud detection, verification of unique persons, refund clawbacks and email verification are still pending; monitor suspicious activity before live rollout.

### Promotions
Go to `/admin/marketing` after granting your admin role (see v0.4). Create a code, 1–50% discount, expiration date (UTC end of day) and max reservations, or edit/disable an existing code using the same name. No default live discount. The checkout amount is calculated on the server, frozen with the payment order and verified by signed callback. One reservation per code per account; pending/failed orders also consume the reservation and are not automatically released. Existing idempotent requests retain original pricing. Avoid discount levels that erase unit margins.

### Analytics and B2B
The dashboard displays aggregated counts for the last 30 UTC calendar days, by event and collection, and gross paid orders split by demo/live payment mode. These are request/event counts, not deduplicated people or verified human visits; bots and repeat visits may be counted. Historical orders are included in gross paid totals, but events start from v0.6. No third-party tracker or individual visit history is introduced. Private business inquiries include contact details and a consent checkbox; admins can view and mark them contacted/closed. Do not include sensitive information in inquiries. No email notification or CRM sync is enabled. Set retention/deletion procedures and publish privacy, consumer and license terms before commercial use. Marketing changes are logged in the admin audit log.

Run `npm test` (12 automated tests) for previous and new flows. Live-mode tests use fake merchant keys and signed test callbacks, not real transactions. No payment, SEO, or provider go-live was performed.

## v0.6.1 — MojiGlobe rebranding
New orbital logo, favicon, site name, localized interface, SEO/social metadata, LiqPay description, exported filenames and manifest branding. MitzvaPop remains the original Jewish artwork subbrand. All 21 collections and 160 entries are retained, with original third-party attributions and license files unchanged. No schema change. To upgrade, stop v0.6, back up the entire data directory and copy it to the new installation, or point DATA_DIR at the existing directory. Keep the same demo/live configuration. Internal cookie/local-storage keys, IDs and payment SKUs are intentionally unchanged for compatibility. The former name may survive in historical user-entered content and existing database records; no such records are rewritten. The new name is provisional pending formal trademark/domain clearance. No deployment, domain registration or live payments have occurred.
