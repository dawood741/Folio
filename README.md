# Folio Business Ledger

Folio is a double-entry ledger for multiple companies built with React, TypeScript, Node.js, Express, and PostgreSQL. Each company has its own accounts, contacts, transactions, and reports. The platform admin manages company workspaces and user access.

## Open the local demo

Visit [Folio locally](http://folio.localhost:4173) and choose **Open demo workspace**. The local setup enables that address with APP_LOCAL_ORIGIN in the project .env. You can also use [the loopback address](http://127.0.0.1:4173). Northline Studio is fictional and the demo uses PKR. Demo activity is saved to the local PostgreSQL database.

The local preview is backed by an isolated PostgreSQL 18 instance on port 55439. The instance uses the ignored `.runtime/postgres` directory. Its connection URL is already in the local `.env`.

If PostgreSQL was stopped, run the following from the project directory on this Windows machine.

```powershell
& 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe' start -D .runtime/postgres -l .runtime/postgres.log -o '-p 55439 -h 127.0.0.1' -w
npm.cmd run dev
```

If PostgreSQL is already running, run just `npm.cmd run dev`.

## Set up Folio and its first administrator

Copy `.env.example` to `.env` and set the database URL, business name, currency, owner email, and owner password. Keep `DEMO_MODE=false` for a production installation. For an existing installation, the companies migration assigns existing users and ledger records to the original business.

```text
npm ci
npm run db:migrate
npm run db:seed
npm run admin:grant -- owner@example.com
npm run build
npm start
```

Sign in as the administrator and open **Admin**. Create a company, then add a user assigned to that company. Folio displays a temporary password once and requires the user to change it before opening their ledger. You can reset passwords and disable or re-enable company users from the same page.

Behind an HTTPS reverse proxy, set `APP_ORIGIN` to the exact public HTTPS origin, set `SECURE_COOKIES=true`, and keep the app listener private to the proxy. Keep database credentials and owner passwords outside the repository. Run `db:seed` with the desired owner password if that password needs to be reset, then remove the plaintext password from the runtime environment. Existing sessions for that owner are invalidated on the reset.

## Serve folio.av-autotech.com

The supplied Caddyfile proxies the public domain to the production app on the same host. Use a separate production environment with HOST=127.0.0.1, PORT=4174, APP_ORIGIN=https://folio.av-autotech.com, SECURE_COOKIES=true, and DEMO_MODE=false. Use a dedicated PostgreSQL database and owner credentials. Build and start the production app using that environment.

In the authoritative DNS zone for av-autotech.com, add an A record named folio with the hosting server's public IPv4 address. When deploying behind a router, forward TCP ports 80 and 443 to the host running Caddy. Once the DNS record and inbound routing work, run Caddy with the included Caddyfile to provision HTTPS. The Node.js and PostgreSQL listeners stay on the private side of the proxy.

## Deploy to Netlify

Connect the GitHub repository to your Netlify project. The build publishes the Vite frontend and exposes the Express API through the Netlify Function. Netlify Database applies the SQL migrations in netlify/database/migrations and supplies its connection to the function.

On a fresh production database, run the seed command with its connection URL and the owner credentials supplied as environment variables. Use `DEMO_MODE=false`. Run `admin:grant` with the production connection URL and the intended administrator's existing email. After the companies migration, use a deploy that supports company-scoped authentication.

## Checks

Run `npm run build` for type checking and a production frontend bundle. Run `npm test` with `TEST_DATABASE_URL` pointing to a separate migrated database whose name ends in `_test`. Tests write fictional transactions and should run against a database reserved for testing.

Use PostgreSQL's `pg_dump` for regular backups and `pg_restore` into a separate database to test recoverability.

## First version

Each company selects one currency during setup. Ledger postings are immediate and posted entries are corrected with linked reversals.
