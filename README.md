# Norbik HRMS backend

NestJS 10, PostgreSQL and Redis. It has its own database, settings and keys, and does not use the Asset backend.

## First start

| # | Step | Command |
|---|---|---|
| 1 | Install (Node.js 20.19 or later) | `npm ci` |
| 2 | Create the database | See [database_docs/README.md](database_docs/README.md) |
| 3 | Create the settings file, then fill in every `<...>` | `copy .env.example .env` |
| 4 | Create the signing key | `npm run generate-key` |
| 5 | Start Redis | |
| 6 | Start for development | `npm run start:dev` |

The API runs on port 8014. `http://localhost:8014/health` shows if it is up.

## Other commands

| Purpose | Command |
|---|---|
| Build | `npm run build` |
| Start the build | `npm start` |
| Store the e-mail account | `npm run set-mail-account` |
| Tests | `npm test` |
| Code check | `npm run lint` |

A server needs `dist`, `node_modules`, `package.json`, `.env` and `keys`. Uploaded files are stored in `uploads`: include that folder in the backup.

## E-mail account

HRMS sends sign-in codes (two-step sign-in) and support messages itself. Without an e-mail account both stop with an error. All other e-mails go through Billing.

1. Run `npm run build`, then `npm run set-mail-account`.
2. Enter the mail server, port, user, password and sender. The password is not shown.
3. The command signs in to the mail server first. It saves only when that works, and replaces the account used before.
4. Restart the backend.

The password is stored encrypted with `COOKIES_ENCRYPTION`. After a change of that key, run the command again.

## Billing

HRMS uses the same Billing application as Asset. Keep `BILLING_HRMS_ENABLED=false` until the running Billing backend has HRMS support and its `HRMS_API_URL` points here. While it is `false`, no organization can register and no e-mail is sent through Billing. Set `NEXT_PUBLIC_BILLING_HRMS_ENABLED` in the frontend to the same value.
