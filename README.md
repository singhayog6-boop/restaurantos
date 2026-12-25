# RestaurantOS

RestaurantOS is a free, open-source restaurant management desktop/web app for small restaurants, cafes, and food counters.

Built by **Aayog Singh**.

## What it includes

- POS billing and order flow
- QR menu / guest ordering flow
- Kitchen display (KDS)
- Table management
- Menu, staff, and basic reports
- Inventory management with auto stock deduction on order placement
- Local desktop mode (no signup/landing, opens directly to management)

## Desktop app (Windows, recommended for restaurant owners)

Build the desktop EXE:

```bash
npm install
npm run build:desktop
```

Output: `.exe-build/RestaurantOS Client.exe`

Double-click the EXE. It runs locally and opens the management app directly.

## Web/dev mode

```bash
npm install
cp .env.example .env
npm run dev
```

Set `JWT_SECRET` and `WEBHOOK_SECRET` in `.env` for web/server deployment.

## License

MIT © 2026 Aayog Singh. See `LICENSE`.
