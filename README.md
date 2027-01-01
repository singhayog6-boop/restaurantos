# RestaurantOS

Open-source, SaaS-style restaurant management platform for POS, QR ordering, kitchen operations, billing, and admin control.

Built by **Aayog Singh**. Licensed under **MIT** (commercial use allowed).

## Screenshots

| Landing | Dashboard |
|---|---|
| <img src="docs/screenshots/landing.png" alt="Landing" width="420" /> | <img src="docs/screenshots/dashboard.png" alt="Dashboard" width="420" /> |

| POS | QR Menu |
|---|---|
| <img src="docs/screenshots/pos.png" alt="POS" width="420" /> | <img src="docs/screenshots/qr-menu.png" alt="QR Menu" width="260" /> |

## Features

- **SaaS flow:** landing, signup/login, onboarding, workspace
- **Operations:** dashboard, POS, orders, KDS, tables
- **QR menu:** customer menu/order flow via QR/link
- **Billing:** receipts and order records
- **Inventory:** stock tracking with auto-deduction on order placement
- **Admin:** super admin panel, roles/staff basics
- **Legal pages:** Terms, Privacy, FAQ

## Quick Start (Local)

```bash
npm install
cp .env.example .env
```

Set in `.env`:

```env
JWT_SECRET=replace_with_a_long_random_secret_at_least_32_chars
WEBHOOK_SECRET=replace_with_a_different_long_random_secret_32_chars
SUPER_ADMIN_BOOTSTRAP_PASSWORD=replace_with_a_strong_admin_password_16_chars
```

Run:

```bash
npm run dev
```

Open http://localhost:3000

## Demo Accounts

**Super Admin**
- Email: `admin@restaurantos.platform`
- Password: your `SUPER_ADMIN_BOOTSTRAP_PASSWORD`

**Restaurant Owner (demo)**
- Sign up from the app
- Complete setup
- Start using POS/Menu/Tables/QR/KDS/Billing

No real customer data is included in this repository.

## QR Menu & Deployment

QR menu works for customers when the app is hosted on a reachable public URL.

- **Local/LAN:** suitable for owner/counter testing; customer QR works only on the same network.
- **Public use:** deploy to a VPS/server with a domain and HTTPS.

Example:

```bash
npm run build
npm run start
```

Use Nginx/Caddy + HTTPS. Keep `.env` and `data/` private.

## Desktop Build (Optional)

```bash
npm run build:desktop
```

Output: `.exe-build/RestaurantOS Client.exe`

## Commercial Use

Commercial use is allowed under the MIT License. You can use, modify, self-host, and deploy it for business use. Keep the copyright/license notice.

## Roadmap / Improvements

- Recipe/BOM-based inventory deduction (exact ingredient quantities)
- End-to-end Playwright UI test suite
- GitHub Actions CI workflow
- Production hardening (backups, monitoring, secret rotation)

## License

MIT © 2026 Aayog Singh
