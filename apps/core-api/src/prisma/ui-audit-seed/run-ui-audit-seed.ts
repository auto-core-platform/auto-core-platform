/**
 * AUT-1232 UI audit demo seed (`npm run db:seed:ui-audit --workspace=core-api`).
 *
 * Runs after `prisma db seed` and adds realistic working data to the tenant `default-workshop`:
 * workshop orders in every status, estimates, invoices, sales orders, purchasing, stock moves,
 * loaners, tyre storage, HR records, agent proposals, §57a records, campaigns and dealer stock.
 * A second run adds nothing.
 *
 * The data goes through the real Nest services (numbering, ledger, status transitions), so this
 * file is compiled with the app and runs from `dist/` (the npm script builds first).
 *
 * List routes that can look empty (see the README section "UI audit demo seed"):
 * - /finance/legacy-open-items: filled by one demo snapshot (AUT-1370) that runs through the real
 *   open-item import apply logic (migration run APPLIED, 64 items, customer `moser` has 55).
 * - /finance/accounting-export-readiness: defaults to the previous calendar month (closed by the lock
 *   date, holds the `UIA-KPI-` invoices and one stock adjustment: preview and create work there).
 *   The current month is open and shows exportable and blocked documents (AUT-1312).
 * - /workshop/intake: a search form, not a list; it lists results only after a search.
 * Not seeded at all: articles below minimum stock. The schema has no minimum stock field.
 */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { assertUiAuditSeedAllowed } from './ui-audit-env-guard.js';

// Before anything is loaded or written: only a local database and NODE_ENV test/development (AUT-1277).
assertUiAuditSeedAllowed(process.env.NODE_ENV, process.env);

// Sent, approved and declined estimates need the send path. The seed never emails the customer
// (notifyCustomerByEmail stays false); the flag only unlocks the state transition in this process.
process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'true';
process.env.ESTIMATE_APPROVAL_BASE_URL ||= 'https://werkstatt.example.at';
// Issuing an invoice archives its branded PDF. Without a bucket (local machine) the archive goes to
// process memory and is discarded at exit: invoice rows, numbers and totals are real, the stored PDF
// is not. With INVOICE_PDF_BUCKET set, the real storage is used.
process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
const useInMemoryPdfArchive = !process.env.INVOICE_PDF_BUCKET?.trim();

// Imported after the environment is set: modules read their feature flags at load time.
const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../../app.module.js');
const { runUiAuditSeed } = await import('./ui-audit-seed.js');
const { installInMemoryInvoicePdfStorage } =
  await import('../../e2e-fullstack/in-memory-invoice-pdf-storage.js');

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
if (useInMemoryPdfArchive) {
  installInMemoryInvoicePdfStorage(app as INestApplication, {
    mockRenderer: true,
  });
}
let exitCode = 0;
try {
  await runUiAuditSeed(app);
  console.log('UI audit seed completed.');
} catch (error) {
  console.error('UI audit seed failed:', error);
  exitCode = 1;
} finally {
  await app.close();
}
process.exit(exitCode);
