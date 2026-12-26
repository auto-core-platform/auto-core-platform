/**
 * AUT-4592: read-only list of supplier bills with a line whose purchase order belongs to another
 * company than the bill (or, for bills without a company, with lines of several companies).
 * Nothing is written; posted bills stay as they are.
 *
 * Usage (from repository root):
 *   npm run purchase:report-mixed-company-bills --workspace=core-api
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  COMPANY_LINE_SELECT,
  describeCompanyLine,
  linesOfOtherCompany,
  type CompanyLine,
} from '../src/purchase/purchase-invoice-company.js';
import { isDirectRun } from './is-direct-run.mjs';

const BATCH_SIZE = 500;

type BillRow = {
  id: string;
  tenant_id: string;
  invoice_number: string | null;
  vendor_invoice_number: string;
  status: string;
  legal_entity_id: string | null;
  lines: Array<{ purchase_order_item: CompanyLine | null }>;
};

export type MixedBillStore = {
  purchaseInvoice: {
    findMany: (args: {
      where?: { id: { gt: string } };
      orderBy: { id: 'asc' };
      take: number;
      select: typeof BILL_SELECT;
    }) => Promise<BillRow[]>;
  };
};

const BILL_SELECT = {
  id: true,
  tenant_id: true,
  invoice_number: true,
  vendor_invoice_number: true,
  status: true,
  legal_entity_id: true,
  lines: {
    select: { purchase_order_item: { select: COMPANY_LINE_SELECT } },
  },
} as const;

export type MixedBill = {
  tenantId: string;
  billId: string;
  billNumber: string | null;
  vendorBillNumber: string;
  status: string;
  lines: string[];
};

export async function reportMixedCompanyBills(
  store: MixedBillStore,
): Promise<MixedBill[]> {
  const mixed: MixedBill[] = [];
  let cursor: string | undefined;
  let batch: BillRow[];

  do {
    batch = await store.purchaseInvoice.findMany({
      ...(cursor ? { where: { id: { gt: cursor } } } : {}),
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
      select: BILL_SELECT,
    });
    for (const bill of batch) {
      const foreign = linesOfOtherCompany(
        bill.lines.flatMap((line) =>
          line.purchase_order_item ? [line.purchase_order_item] : [],
        ),
        bill.legal_entity_id,
      );
      if (foreign.length === 0) continue;
      mixed.push({
        tenantId: bill.tenant_id,
        billId: bill.id,
        billNumber: bill.invoice_number,
        vendorBillNumber: bill.vendor_invoice_number,
        status: bill.status,
        lines: foreign.map(describeCompanyLine),
      });
    }
    cursor = batch.at(-1)?.id;
  } while (batch.length === BATCH_SIZE);

  return mixed;
}

async function runCli(): Promise<MixedBill[]> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  return reportMixedCompanyBills(prisma).finally(
    () => prisma.$disconnect(),
  );
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  runCli()
    .then((bills) => {
      console.log(JSON.stringify(bills, null, 2));
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
