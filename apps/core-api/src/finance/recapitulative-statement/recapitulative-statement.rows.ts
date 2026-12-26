import { Prisma } from '@prisma/client';
import type { RecapitulativeStatementRowDto } from './recapitulative-statement.dto.js';

/** A frozen document and the sign its net amount counts with. */
export type StatementDocument = { snapshot: unknown; sign: 1 | -1 };

type StatementSnapshot = {
  total_net: string;
  items: ReadonlyArray<{ net: string; non_revenue?: unknown }>;
  tax_case?: {
    code: string;
    seller_vat_id: string | null;
    customer_vat_id: string | null;
  };
  customer: {
    company_name: string | null;
    first_name: string;
    last_name: string;
  };
};

const KIND_BY_TAX_CASE: Record<string, 'SUPPLY' | 'SERVICE'> = {
  IC_SUPPLY: 'SUPPLY',
  REVERSE_CHARGE: 'SERVICE',
};

/** AUT-4550: money paid for the customer is in the total but is no part of the supply. */
function suppliedNet({ total_net, items }: StatementSnapshot): Prisma.Decimal {
  return items
    .filter((item) => item.non_revenue)
    .reduce((net, item) => net.sub(item.net), new Prisma.Decimal(total_net));
}

/** Zusammenfassende Meldung: one row per seller UID, customer UID and kind. */
export function recapitulativeRows(
  documents: readonly StatementDocument[],
): RecapitulativeStatementRowDto[] {
  const rows = new Map<
    string,
    Omit<RecapitulativeStatementRowDto, 'netAmount'> & { net: Prisma.Decimal }
  >();
  for (const document of documents) {
    const snapshot = document.snapshot as StatementSnapshot | null;
    const taxCase = snapshot?.tax_case;
    const kind = taxCase ? KIND_BY_TAX_CASE[taxCase.code] : undefined;
    if (!snapshot || !taxCase?.customer_vat_id || !kind) continue;
    const key = `${taxCase.seller_vat_id}|${taxCase.customer_vat_id}|${kind}`;
    const row = rows.get(key) ?? {
      sellerVatId: taxCase.seller_vat_id,
      customerVatId: taxCase.customer_vat_id,
      customerName:
        snapshot.customer.company_name ??
        `${snapshot.customer.first_name} ${snapshot.customer.last_name}`,
      kind,
      net: new Prisma.Decimal(0),
    };
    row.net = row.net.add(suppliedNet(snapshot).mul(document.sign));
    rows.set(key, row);
  }
  return [...rows.values()]
    .filter((row) => !row.net.isZero())
    .sort(
      (left, right) =>
        left.customerVatId.localeCompare(right.customerVatId) ||
        left.kind.localeCompare(right.kind),
    )
    .map(({ net, ...row }) => ({ ...row, netAmount: net.toFixed(2) }));
}
