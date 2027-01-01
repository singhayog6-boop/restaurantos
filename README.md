# 🍽️ RestaurantOS

**Free, open-source, SaaS-style restaurant management platform** — built for real restaurant workflows.

Built by **Aayog Singh**.

> Run it for your own restaurant, customize it, self-host it, or use it commercially. MIT licensed.

## ✨ What you get

- 🏠 **SaaS-style flow** — landing, signup/login, onboarding, workspace
- 📊 **Owner dashboard** — sales, orders, menu, staff, inventory, settings
- 🧾 **POS + billing/receipts** — fast order billing
- 👨‍🍳 **Kitchen Display (KDS)** — live kitchen tickets
- 📱 **QR Menu** — customers scan and order
- 📦 **Inventory** — stock tracking + auto stock deduction on order placement
- 👥 **Staff & roles** — basic role-based access
- 🛡️ **Super Admin panel** — platform/admin controls
- 📄 **Terms / Privacy / FAQ** pages

## 📸 Screenshots

| Landing | Dashboard |
|---|---|
| ![Landing](docs/screenshots/landing.png) | ![Dashboard](docs/screenshots/dashboard.png) |

| POS | QR Menu |
|---|---|
| ![POS](docs/screenshots/pos.png) | ![QR Menu](docs/screenshots/qr-menu.png) |

## 🚀 Quick start (local)

```bash
npm install
cp .env.example .env
```

Set in `.env`:
- `JWT_SECRET` (32+ chars)
- `WEBHOOK_SECRET` (32+ chars, different)
- `SUPER_ADMIN_BOOTSTRAP_PASSWORD` (16+ chars)

Run:

```bash
npm run dev
```

Open: http://localhost:3000

## 🔑 Demo / sample accounts

### Super Admin
- Email: `admin@restaurantos.platform`
- Password: the value you set in `SUPER_ADMIN_BOOTSTRAP_PASSWORD`

### Demo Restaurant Owner
1. Open the app → **Sign up**
2. Create your owner account
3. Complete setup (workspace is created free)
4. Start using POS / Menu / Tables / QR / KDS / Billing

> No real customer data is included in this repo. Use your own test/demo data.

## 🌐 QR Menu + Deployment (important)

QR menu works for customers when the app is reachable on a public URL.

- **Local desktop/PC:** great for owner/counter use. QR may work only on the same device/LAN.
- **Public customer QR:** deploy on a VPS/server/domain (or expose a public URL).

### Simple VPS deployment
```bash
npm run build
npm run start
```
Set production `.env` (`NODE_ENV=production`, strong secrets, `DATA_DIR`) and put behind Nginx/Caddy + HTTPS.

## 🖥️ Desktop app (optional)

```bash
npm run build:desktop
```
Output: `.exe-build/RestaurantOS Client.exe`

## 💼 Commercial use

**Yes — commercial use is allowed** under the MIT License. You can use, modify, self-host, sell services around, or deploy it for a restaurant/business. Please keep the license/copyright notice.

## 🛠️ What can be improved next

- Full recipe/BOM-based inventory deduction (exact ingredient quantities per dish)
- Automated end-to-end UI tests (Playwright flows)
- CI workflow (GitHub Actions) — add with a token that has `workflow` scope
- Production hardening for your deployment (HTTPS, backups, monitoring, secrets rotation)
- Multi-restaurant/cloud hosting polish

## License

MIT © 2026 Aayog Singh
