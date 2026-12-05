import { BankAllocationService } from '../../bank-reconciliation/bank-allocation.service.js';
import { BankReconciliationService } from '../../bank-reconciliation/bank-reconciliation.service.js';
import { service, type UiAuditSeedContext } from './ui-audit-context.js';
import { viennaDate } from './ui-audit-dates.js';

export const UI_AUDIT_STATEMENT_ID = 'UIA-STMT-01';
/** Demo IBAN of the seed legal entity (receiving account of the bank statement). */
const DEMO_IBAN = 'AT611904300234573201';

type StatementEntry = {
  ref: string;
  amount: string;
  remitter: string;
  remittance: string;
};

/** A minimal camt.053.001.02 statement with booked EUR credits. */
export function buildCamt053(
  entries: StatementEntry[],
  bookingDate: string,
): string {
  const ntry = entries
    .map(
      (entry) => `
      <Ntry>
        <Amt Ccy="EUR">${entry.amount}</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>${bookingDate}</Dt></BookgDt>
        <ValDt><Dt>${bookingDate}</Dt></ValDt>
        <AcctSvcrRef>${entry.ref}</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <RltdPties><Dbtr><Nm>${entry.remitter}</Nm></Dbtr></RltdPties>
          <RmtInf><Ustrd>${entry.remittance}</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <Stmt>
      <Id>${UI_AUDIT_STATEMENT_ID}</Id>
      <Acct><Id><IBAN>${DEMO_IBAN}</IBAN></Id></Acct>${ntry}
    </Stmt>
  </BkToCstmrStmt>
</Document>`;
}

/**
 * Imports a bank statement through the real camt.053 import: one credit pays the workshop
 * invoice of `paidOrderId` (confirmed, so the invoice turns PAID), one credit stays open for
 * the reconciliation list.
 */
export async function seedUiAuditBank(
  ctx: UiAuditSeedContext,
  paidOrderId: string | undefined,
): Promise<void> {
  const existing = await ctx.prisma.bankStatementImport.findFirst({
    where: { tenant_id: ctx.tenantId, statement_id: UI_AUDIT_STATEMENT_ID },
    select: { id: true },
  });
  if (existing) {
    ctx.log('bank: statement already imported');
    return;
  }
  const invoice = paidOrderId
    ? await ctx.prisma.invoice.findFirst({
        where: { tenant_id: ctx.tenantId, workshop_order_id: paidOrderId },
        select: {
          id: true,
          invoice_number: true,
          total_gross: true,
          legal_entity_id: true,
        },
      })
    : null;
  if (!invoice?.invoice_number || !invoice.legal_entity_id) {
    ctx.log('bank: no issued workshop invoice to pay, statement skipped');
    return;
  }
  // Bank reconciliation is an owner-only opt-in per tenant (finance settings). The demo tenant turns
  // it on so that /finance/bank-reconciliation can be audited; the seed admin is not an owner.
  await ctx.prisma.financeSettings.updateMany({
    where: { tenant_id: ctx.tenantId },
    data: { bank_reconciliation_enabled: true },
  });
  await ctx.prisma.legalEntity.updateMany({
    where: { tenant_id: ctx.tenantId, id: invoice.legal_entity_id, iban: null },
    data: { iban: DEMO_IBAN },
  });

  const paymentRef = `${UI_AUDIT_STATEMENT_ID}-1`;
  const xml = buildCamt053(
    [
      {
        ref: paymentRef,
        amount: invoice.total_gross.toFixed(2),
        remitter: 'Leitner Bau GmbH',
        remittance: `Rechnung ${invoice.invoice_number}`,
      },
      {
        ref: `${UI_AUDIT_STATEMENT_ID}-2`,
        amount: '250.00',
        remitter: 'Johanna Huber',
        remittance: 'Anzahlung Winterreifen',
      },
    ],
    viennaDate(-1),
  );
  const buffer = Buffer.from(xml, 'utf8');
  await service(ctx, BankReconciliationService).importStatement({
    buffer,
    size: buffer.length,
    originalname: 'uia-kontoauszug.xml',
    mimetype: 'application/xml',
  } as Express.Multer.File);

  const transfer = await ctx.prisma.bankTransaction.findFirst({
    where: { tenant_id: ctx.tenantId, bank_ref: paymentRef },
    select: { id: true, version: true },
  });
  if (transfer) {
    await service(ctx, BankAllocationService).confirm(transfer.id, {
      transactionVersion: transfer.version,
      invoiceId: invoice.id,
    });
  }
  ctx.log('bank: statement imported, one payment matched');
}
