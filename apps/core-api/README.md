<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Native ESM runtime contract

The API is a native Node.js ESM application. It requires Node.js 22 or newer,
uses `type: module` with TypeScript NodeNext resolution, and keeps explicit
`.js` extensions on relative runtime imports. Production starts from the
compiled `dist/main.js` entry point.

Use the repository scripts for supported TypeScript entry points:

- `npm run openapi:generate` builds the API and then runs the compiled
  `scripts/generate-openapi.mjs`, which boots the application so Nest decorator
  metadata is available while the application is inspected.
- Operational scripts such as `check:cloudrun-env`, `db:baseline`, and the
  seed commands use `tsx` and are safe ESM entry points.
- `npm run verify:esm-artifact` checks a previously built `dist/` artifact for a
  native ESM entry point, explicit relative extensions, and CommonJS runtime
  syntax. Run `npm run build` first. CI invokes this after the backend build
  step so the compiler is not run twice.

Bundling/tree-shaking, artificial top-level await, and a public dual
CommonJS/ESM package distribution are intentionally outside this private
application's runtime contract.

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## HTTP-triggered crons (AUT-715)

QA core-api runs cron in **HTTP mode** (`SCHEDULER_MODE=http`, set in `cloudbuild.yaml`): Cloud Scheduler hits `POST /api/internal/cron/:jobName` on the service `run.app` URL (OIDC, not Firebase session auth). Local development and any environment without `SCHEDULER_MODE` use in-process crons via `@nestjs/schedule` (`in-process`, the default). Job list, schedules, adding a job and rollback: [core-api-http-cron runbook](../../docs/internal/05-Runbooks/core-api-http-cron.md).

| Variable | When required | Purpose |
| --- | --- | --- |
| `SCHEDULER_MODE` | Optional (`in-process`, `http`, `off`) | `http` disables in-process crons and enables the internal endpoint; `off` disables both (pdf-worker). |
| `CRON_OIDC_AUDIENCE` | Required when `SCHEDULER_MODE=http` | Must match the core-api Cloud Run URL used as the scheduler target (token `aud`). |
| `CRON_INVOKER_SA_EMAIL` | Required when `SCHEDULER_MODE=http` | Service account email Cloud Scheduler uses; token `email` must match and be verified. |

Pdf-worker deploy sets `SCHEDULER_MODE=off`. `cloudbuild.staging.yaml` never sets `SCHEDULER_MODE`, so it stays in-process.

Example manual invoke (replace placeholders; never commit real URLs or emails):

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $(gcloud auth print-identity-token --audiences=https://core-api-PLACEHOLDER.run.app)" \
  "https://core-api-PLACEHOLDER.run.app/api/internal/cron/notification-outbox-recovery"
```

## UI audit demo seed (AUT-1232)

Fills the tenant `default-workshop` with realistic working data, so that UI audits and screenshots
see populated lists instead of empty states.

```bash
npx prisma migrate deploy
npx prisma db seed
npm run db:seed:ui-audit --workspace=core-api
```

- The script builds core-api and boots the compiled Nest app context. All data goes through the
  real services, so numbering, ledger entries and status transitions are the same as in the UI.
- It is idempotent. Rows carry `UIA-` markers (order notes, invoice numbers, idempotency keys), and
  a second run creates nothing.
- Dates are relative to today (Europe/Vienna). All texts are German.
- It does not need dealer-stock vehicles from `prisma db seed` (see AUT-1229). It buys its own.
- Without `INVOICE_PDF_BUCKET`, issued invoice PDFs are kept in process memory and discarded. The
  invoice rows and numbers are real.
- The process sets `CUSTOMER_ESTIMATE_SEND_ENABLED` and `INVOICE_BRANDING_WRITER_ENABLED` for itself.
  No customer e-mail is sent.
- It turns on bank reconciliation for the tenant and imports one demo camt.053 statement.
- It adds two stocked bins per site (`WH-VIE-01-A01/A02` at MAIN, `WH-GRZ-01-A01/A02` at GRZ),
  booked as manual receipts. The same parts lie at both sites, so `/stock-transfers` works in both
  directions. Stock from `prisma db seed` sits on warehouse locations, which transfers cannot use.
- Pick list (`/workshop/pick-list`, AUT-2059): 5 staging totes per site (`VIE-TOTE-01..05`,
  `GRZ-TOTE-01..05`), part stock for the workshop orders on MAIN bins, an open ON_HAND reservation for
  every pick line (`UIA-WO-11` keeps a Fehlmenge on `WB-1034-BOS`), `UIA-WO-10` fully and `UIA-WO-11`
  partly staged (plus a REQUESTED part line). `quantity_reserved` outside bins and totes is reset to 0,
  because reservations only exist on bins. The default fixtures of `prisma db seed` stay unchanged.
- Legacy open items (`/finance/legacy-open-items`, AUT-1370): one snapshot of 64 items with an `as of`
  date three days back. It runs through the import apply logic (`applyLegacyOpenItemRow`,
  `publishOpenItemSnapshot`), so the migration run is APPLIED and current. It covers overdue, not due,
  partly paid, credit memo and payment (negative remaining), no due date, instalments, remaining 0 and
  one customer with 55 items (second page). The list hides the settled item (remaining 0) until "show settled" is on. Upload staging (GCS) is not needed. A second run adds nothing.
- It adds tenant agent rules: `workshop_order.add_line` and `customer.update` are PROPOSE, so
  `/agent/supervision` shows open proposals with their trace.
- Accounting export (`/finance/accounting-export-readiness`, AUT-1312): the demo legal entity gets an
  enabled RZL profile (`ACP-RZL-AT-EUR-1`, Steuercodes set), so standard invoices are exportable.
  Three invoices stay blocked (`UIA-AEX-01..03`: cancelled, margin scheme, missing allocation), and two
  stock adjustments (`UIA-AEX stock adjustment`) lie in the export scope, one this month and one on the
  last day of last month. The lock date is set to the end of last month (only if empty), so preview and
  create work for last month, while this month shows the period lock. `ui-audit:up` sets the RZL release flag.
- Order from a parts requisition (AUT-1578): workshop order `UIA-WO-11` gets a missing part line (`AF-1006-BOS`, 2 pcs)
  with a requisition and a SENT purchase order whose item is linked to that reservation (status ORDERED), so
  `parts_reservations` is not empty and receiving into the job tote and the locks on reserved items can be tried.
- Log in as `tablet-mechanic@auto.core.at` to see today's tasks in `/mechanic/queue`.
- Workshop KPIs (`/workshop/reports/kpis`, dashboard card): every active mechanic (Vienna, and
  Stefan Wallner in Graz) gets invoiced `UIA-KPI-` orders from the first day of the previous month
  up to today, with labor entries over and under the standard time. A job never spans two months, and
  its invoice is dated 5 minutes after its last labor entry. Nothing lies after the seed time, so early on a Monday (before
  the first task of the day is finished, work starts at 08:00) the current week has no work yet.
- The admin `testauto@auto.core.at` gets its own employee record (Thomas Brunner, workshop manager,
  booked as service advisor) with a leave entitlement for the current year and a few clock times,
  so "Mein Urlaub" in `/hr/leave` and the own clock in `/hr/clock` work for the admin.

| Route | Why it can look empty |
| --- | --- |
| `/finance/legacy-open-items` | Filled only by a legacy migration import. |
| `/finance/accounting-export-readiness` | The default filter is the previous month, which holds only the `UIA-KPI-` workshop invoices. Choose the current month for the rest. |
| `/workshop/intake` | A search form. It lists results after a search. |
| Articles below minimum stock | Not possible. The schema has no minimum stock field. |

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
