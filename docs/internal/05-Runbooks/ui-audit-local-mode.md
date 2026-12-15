# Local UI test mode: `npm run ui-audit:up`

One command starts the app locally with the real backend and a signed test login. No Firebase login is needed. Use it for UI audits, screenshots and manual browser checks. It runs on Windows (Git Bash and PowerShell), macOS and Linux.

```bash
npm run ui-audit:up      # start as admin, opens on /agent/supervision
npm run ui-audit:down    # stop everything and free the ports
```

## What `ui-audit:up` does

1. Uses the worktrees Postgres container (`docker-compose.worktrees.yml`, port 5433) and starts it with `docker compose up -d` if needed. If `DATABASE_URL` is set, it uses that server and its credentials instead, but always with its own database name.
2. Creates the database `acp_ui_audit` if it is missing, runs `prisma generate` (so a fresh worktree after `npm ci` uses its own Prisma client, not one from a parent checkout), runs `prisma migrate deploy`, and seeds a new database with `prisma db seed` and, if the script exists, `db:seed:ui-audit`. An existing database is not seeded again.
3. Builds core-api only when `apps/core-api/dist` is missing or older than `src`, then starts it with `NODE_ENV=test`, a new random `TEST_JWT_SECRET` and a `SCOPE_CONTEXT_HMAC_SECRET` that stays the same per checkout (without it, `POST /api/auth/scope-context` returns 503).
4. Signs a test JWT for the chosen user. The `firebase_uid` is read from the database.
5. Starts Vite with the token, the API proxy and every `_VITE_FEATURE_*` flag from the `substitutions` in `cloudbuild.yaml`. core-api gets the production backend switches `INVOICE_BRANDING_WRITER_ENABLED`, `ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED` and `CUSTOMER_ESTIMATE_SEND_ENABLED` (read from the `--set-env-vars` of `cloudbuild.yaml`, only when `true`; with the estimate switch also `ESTIMATE_APPROVAL_BASE_URL=https://kva.local.test`). An env var you set yourself wins. The start output lists them under `Flags`.
6. Stores PDFs in memory (`E2E_FULLSTACK_IN_MEMORY_PDF=true`, accepted by core-api only with `NODE_ENV=test`, never in production) and import uploads in the temp dir (`IMPORT_UPLOAD_STORAGE=local`). No `INVOICE_PDF_BUCKET` is needed: "Drucken"/PDF for invoices, credit notes, estimates and job cards works, and so does the import wizard for normal CSV uploads. Not covered: weekly-report links and very large imports (direct upload). PDFs are lost when core-api restarts, so generate them again after `ui-audit:up`. A missing bucket in any other mode fails at once and is not retried.
7. Replaces Firebase Admin in core-api by an in-memory stub (`FIREBASE_ADMIN_STUB=true`, accepted only with `NODE_ENV=test`, never in production; listed under `Flags`). Inviting members (team `POST /api/tenant-members/invite` and platform `POST /api/platform/tenants/:id/members/invite`) returns 201 without credentials or emulator, the member appears in the list and the invite link is a local dummy URL. No real Firebase call and no email goes out. The stub state is lost when core-api restarts. Without `--reset` the database keeps the stub's uids: after a restart, re-inviting an earlier invitee gives 409 and "Erneut senden" 503, and seeded users are unknown to the stub (role change, tenant switch, invite of a seeded email). Use `--reset` for a clean invite run.
8. Waits until `/api/health` and the web page answer, then prints the web URL, API URL, role, token file and log files.

A second run without `--reset` reuses the database and the build and is ready in about 10 seconds. `ui-audit:up` stops a previous ui-audit run first.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `--role admin\|tech\|<email>` | `admin` | `admin` = `testauto@auto.core.at`, `tech` = `tablet-mechanic@auto.core.at` (opens `/mechanic/queue`), or any seeded e-mail |
| `--reset` | off | Drop and recreate the database, then migrate and seed again; only for `--db` names starting with `acp_ui_audit` |
| `--db <name>` | `acp_ui_audit` | Database name |
| `--api-port <port>` | `3385` | core-api port |
| `--web-port <port>` | `5199` | Vite port |
| `--allow-partial-seed` | off | Continue when the seed aborts part-way |

Switch the role by running `up` again, for example `npm run ui-audit:up -- --role tech`. In Windows PowerShell 5.1, quote the separator: `npm run ui-audit:up '--' --role tech`.

## Online booking requests (AUT-1897)

`db:seed:ui-audit` switches online booking on for MAIN (flag, five appointment types, fixed link `ui-audit-main`), so the menu item "Buchungsanfragen" (`/workshop/booking-requests`) is visible after `--reset`. No OTP code or SQL is needed: the requests are already verified. Their slots lie on the 2nd and 3rd workday after the seed run (Mon-Fri), each `HELD` request on its own bay and hour, so no bay overlaps a seed order.

| Marker | State | Case |
| --- | --- | --- |
| `UIA-BR-01` | HELD | Existing customer, e-mail and plate match exactly |
| `UIA-BR-02` | HELD | Existing customer (plate known), new e-mail |
| `UIA-BR-03` | HELD | Plate not on file (other vehicle) |
| `UIA-BR-04` | HELD | New customer, no vehicle given |
| `UIA-BR-05` | HELD | Vehicle with an open order |
| `UIA-BR-06` | HELD | Reservation lapses in 1 hour (from seed run) |
| `UIA-BR-07` | REJECTED | Rejected, no capacity |
| `UIA-BR-08` | EXPIRED | Expired |

The marker is the start of the request message. `UIA-BR-07` and `UIA-BR-08` exist only as data: the list shows `HELD` requests only. Re-running the seed adds nothing. After 1 h `UIA-BR-06` leaves the list, after 24 h all requests do (holds last 24 h), and a run without `--reset` does not refill it. Use `--reset` for a fresh set. Public requests (`/book/ui-audit-main`) still stop at the unsent OTP code (AUT-1876).

## When the seed aborts

If `prisma db seed` or `db:seed:ui-audit` fails, `ui-audit:up` stops with an error that names the failed step. The rows seeded before that step exist. Choose one:

- `--allow-partial-seed`: start anyway with the incomplete data (the summary shows `Seed: partial`).
- Fix the seed, then run again with `--reset`.

## Safety rules

- Local test mode only. The command aborts when `NODE_ENV=production` is set or the database is not on `localhost`/`127.0.0.1`.
- Secrets, the token, PIDs and logs are stored in `tools/ui-audit/.state/` (gitignored). The console shows the token file path, never the token.
- `--reset` only drops databases named `acp_ui_audit*` and aborts for any other `--db` name; it never drops the database in your `DATABASE_URL`.
- A database that already holds seed data (users) is not seeded again, even without the local status file.

## Known limits

- The user menu shows the placeholder identity `e2e-fullstack@auto.core.test`. The API still acts as the chosen user.
- `tablet-mechanic@auto.core.at` has no linked mechanic in the default seed, so `/mechanic/queue` shows "Mechaniker-Profil nicht verknüpft". `--role grok-bot-tech@auto.core.at` shows a linked mechanic.
- With `DATABASE_URL` pointing at a Postgres outside the worktrees container, the database is created with `psql`. On Windows this path does not work yet (AUT-1234). Use the worktrees container there (unset `DATABASE_URL`).
- `ui-audit:down` only stops processes it started. If another program holds port 3385 or 5199, it says so and exits 0.
