# RestaurantOS (Open Source, SaaS-style)

Free, open-source restaurant management platform (SaaS-style) — POS, QR menu, kitchen display, orders, billing/receipts, inventory, staff, and admin panel.

Built by **Aayog Singh**.

## What’s included

- Landing + signup/login + onboarding (SaaS-style flow)
- Owner dashboard / management workspace
- POS billing, orders, KDS
- QR menu for customers
- Bills/receipts/invoice records
- Inventory (with auto stock deduction on order placement)
- Staff/roles basics
- Super Admin panel (platform mode)
- Terms / Privacy / FAQ pages

## Quick start (local)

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

## Sample accounts (after you start)

### Super Admin
- Email: `admin@restaurantos.platform`
- Password: the value you set in `SUPER_ADMIN_BOOTSTRAP_PASSWORD`

### Demo Restaurant Owner (create in 30 sec)
1. Open app → Sign up
2. Create owner account
3. Complete setup / workspace gets created (free)
4. Use dashboard (POS, menu, tables, QR, KDS, billing)

(You can also create your own test data. No real customer data is included in this repo.)

## QR menu note (important)

QR menu works for customers when the app is reachable on a public URL/server.
- Local desktop/local PC: good for owner/counter; QR may work only on same LAN.
- Public customer QR: deploy on VPS/server/domain (or expose a public URL).

## Deployment (simple VPS)

1. Build: `npm run build`
2. Set production `.env` (`NODE_ENV=production`, strong secrets, `DATA_DIR`)
3. Start: `npm run start`
4. Put behind Nginx/Caddy + HTTPS domain.

(Use your own server/VPS. Keep `.env` and `data/` private.)

## Desktop app (optional)

```bash
npm run build:desktop
```

Output: `.exe-build/RestaurantOS Client.exe` (local desktop mode).

## License

MIT © 2026 Aayog Singh.
