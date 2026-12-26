/**
 * The data log (DEP) and the receipt contents that go with it (AUT-4500). The log holds signed receipts
 * only as compact signatures: no line texts and no ACP numbers (BMF-AV 175/2026, 3.2.1.3).
 */

type Body = Record<string, unknown>;

export type DepReceipt = {
  /** The signed text, `_R1-…`; the QR code is the same text followed by the signature. */
  payload: string;
  amounts: {
    standard: string;
    reduced1: string;
    reduced2: string;
    zero: string;
    special: string;
    total: string;
  };
};

export type CashBookMovement = {
  number: number;
  signing_state: string;
  started_at: Date;
  original_time: Date | null;
  original_receipt_number: string | null;
  reason: string | null;
  response_body: unknown;
  corrects_movement: { number: number } | null;
  lines: {
    business_case: string;
    amount: { toString(): string };
    invoice: { invoice_number: string | null } | null;
    credit_note: { credit_number: string | null } | null;
    old_document_number: string | null;
  }[];
  tenders: { kind: string; amount: { toString(): string } }[];
};

const toCents = (value: string) =>
  Math.round(Number(value.replace(',', '.')) * 100);
const money = (cents: number) => (cents / 100).toFixed(2);

function depReceipt(compact: string): DepReceipt {
  const payload = Buffer.from(
    compact.split('.')[1] ?? '',
    'base64url',
  ).toString('utf8');
  // Counted from the end: …, five amounts, turnover counter, certificate serial, chain value.
  const cents = payload.split('_').slice(-8, -3).map(toCents);
  if (cents.length !== 5 || cents.some(Number.isNaN)) {
    throw new Error('Unreadable data log entry');
  }
  const [standard, reduced1, reduced2, zero, special] = cents.map(money);
  const total = money(cents.reduce((sum, value) => sum + value, 0));
  return {
    payload,
    amounts: { standard, reduced1, reduced2, zero, special, total },
  };
}

export function parseDataLog(log: string): DepReceipt[] {
  const groups = (JSON.parse(log) as Body)['Belege-Gruppe'];
  return (Array.isArray(groups) ? (groups as Body[]) : []).flatMap((group) =>
    ((group['Belege-kompakt'] as string[] | undefined) ?? []).map(depReceipt),
  );
}

function cashBookEntry(movement: CashBookMovement) {
  return {
    number: movement.number,
    state: movement.signing_state,
    time: (movement.original_time ?? movement.started_at).toISOString(),
    paperReceiptNumber: movement.original_receipt_number,
    reason: movement.reason,
    correctsNumber: movement.corrects_movement?.number ?? null,
    lines: movement.lines.map((line) => ({
      businessCase: line.business_case,
      amount: line.amount.toString(),
      invoiceNumber: line.invoice?.invoice_number ?? null,
      creditNoteNumber: line.credit_note?.credit_number ?? null,
      oldDocumentNumber: line.old_document_number,
    })),
    payments: movement.tenders.map((tender) => ({
      kind: tender.kind,
      amount: tender.amount.toString(),
    })),
  };
}

function signedLines(receipt: Body): unknown[] {
  const schema = receipt.schema as { standard_v1?: Body } | undefined;
  return (schema?.standard_v1?.line_items as unknown[] | undefined) ?? [];
}

/**
 * One entry per receipt of the data log, with the same amounts, plus the cash book of the same time.
 * A log entry the provider's receipt list does not explain is listed under `unmatchedReceipts`.
 */
export function buildReceiptContents(input: {
  dataLog: string;
  providerReceipts: Body[];
  movements: CashBookMovement[];
  inPeriod: (time: Date) => boolean;
}) {
  const bySignedText = new Map(
    input.providerReceipts.map((receipt) => {
      const qr =
        typeof receipt.qr_code_data === 'string' ? receipt.qr_code_data : '';
      return [qr.slice(0, qr.lastIndexOf('_')), receipt];
    }),
  );
  const movementByReceiptId = new Map(
    input.movements.flatMap((movement) => {
      const id = (movement.response_body as Body | null)?._id;
      return typeof id === 'string' ? [[id, movement] as const] : [];
    }),
  );
  const unmatched: string[] = [];
  const receipts = parseDataLog(input.dataLog).flatMap((entry) => {
    const receipt = bySignedText.get(entry.payload);
    if (!receipt) {
      unmatched.push(entry.payload);
      return [];
    }
    const movement = movementByReceiptId.get(String(receipt._id));
    return [
      {
        providerReceiptNumber: String(receipt.receipt_number),
        type: receipt.receipt_type,
        signedAt: new Date(Number(receipt.time_signature) * 1000).toISOString(),
        signed: receipt.signed !== false,
        amounts: entry.amounts,
        lines: signedLines(receipt),
        metadata: receipt.metadata ?? null,
        movement: movement ? cashBookEntry(movement) : null,
      },
    ];
  });
  const cashBook = input.movements
    .filter((m) => input.inPeriod(m.original_time ?? m.started_at))
    .map(cashBookEntry);
  return { receipts, cashBook, unmatchedReceipts: unmatched };
}
