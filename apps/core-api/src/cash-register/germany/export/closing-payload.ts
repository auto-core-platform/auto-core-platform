import type { CashBusinessCase, CashMovementState } from '@prisma/client';

/** One closing in the shape of the DSFinV-K API (AUT-4495). Pure; stored movements never change. */

type Amount = { toString(): string };

export type PayloadMovement = {
  id: string;
  number: number;
  signing_state: CashMovementState;
  user_id: string;
  started_at: Date;
  ended_at: Date | null;
  original_time: Date | null;
  original_receipt_number: string | null;
  reason: string | null;
  error_text: string | null;
  tse_data: unknown;
  corrects_movement: {
    id: string;
    closing: { number: number } | null;
  } | null;
  lines: {
    business_case: CashBusinessCase;
    vat_key: number;
    vat_rate: Amount | null;
    amount: Amount;
    invoice: { invoice_number: string | null; date_day: Date } | null;
    credit_note: { credit_number: string | null } | null;
    old_document_number: string | null;
    old_document_date: Date | null;
  }[];
  tenders: { kind: 'CASH' | 'CARD'; amount: Amount }[];
};

export type ClosingPayloadInput = {
  number: number;
  businessDay: string;
  createdAt: Date;
  clientId: string;
  userNames: ReadonlyMap<string, string | null>;
  movements: PayloadMovement[];
};

const BUSINESS_CASES: Record<CashBusinessCase, string> = {
  FORDERUNGSAUFLOESUNG: 'Forderungsaufloesung',
  GELDTRANSIT: 'Geldtransit',
  AUSZAHLUNG: 'Auszahlung',
  PRIVATEINLAGE: 'Privateinlage',
  PRIVATENTNAHME: 'Privatentnahme',
  EINZAHLUNG: 'Einzahlung',
  DIFFERENZ_SOLL_IST: 'DifferenzSollIst',
  ANZAHLUNGSEINSTELLUNG: 'Anzahlungseinstellung',
};

/** The VAT definitions every provider organization has: 1 = 19 %, 2 = 7 %, 5 = not taxable. */
const RATE_OF_KEY: Record<number, number> = { 1: 19, 2: 7 };

const cents = (value: Amount) => Math.round(Number(value.toString()) * 100);
const euros = (value: number) => value / 100;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const sum = (rows: { amount: Amount }[]) =>
  rows.reduce((total, row) => total + cents(row.amount), 0);
const cut = (value: string, length: number) => value.slice(0, length);

type Line = PayloadMovement['lines'][number];

/** The VAT is taken out of the gross amount of one line. */
function vatCents(line: Line): number {
  const rate = line.vat_rate
    ? Number(line.vat_rate.toString())
    : (RATE_OF_KEY[line.vat_key] ?? 0);
  return Math.round((cents(line.amount) * rate) / (100 + rate));
}

/**
 * Gross, net and VAT per VAT key. VAT is rounded per line and then added up, so transactions and
 * closing totals agree to the cent.
 */
function amountsPerVatId(lines: Line[]) {
  const keys = [...new Set(lines.map((line) => line.vat_key))].sort();
  return keys.map((key) => {
    const rows = lines.filter((line) => line.vat_key === key);
    const gross = sum(rows);
    const vat = rows.reduce((total, row) => total + vatCents(row), 0);
    return {
      incl_vat: euros(gross),
      excl_vat: euros(gross - vat),
      vat: euros(vat),
      vat_definition_export_id: key,
    };
  });
}

function paymentTypes(tenders: PayloadMovement['tenders']) {
  return (['CASH', 'CARD'] as const)
    .map((kind) => ({
      kind,
      rows: tenders.filter((tender) => tender.kind === kind),
    }))
    .filter(({ kind, rows }) => rows.length > 0 || kind === 'CASH')
    .map(({ kind, rows }) => ({
      type: kind === 'CASH' ? 'Bar' : 'Unbar',
      currency_code: 'EUR',
      amount: euros(sum(rows)),
    }));
}

function external(number: string | null, date?: Date | null) {
  return number
    ? [
        {
          type: 'ExterneRechnung',
          external_export_id: cut(number, 40),
          ...(date ? { date: seconds(date) } : {}),
        },
      ]
    : [];
}

function references(movement: PayloadMovement, input: ClosingPayloadInput) {
  const documents = movement.lines.flatMap((line) => [
    ...external(line.invoice?.invoice_number ?? null, line.invoice?.date_day),
    ...external(line.credit_note?.credit_number ?? null),
    ...external(line.old_document_number, line.old_document_date),
  ]);
  const original = movement.corrects_movement;
  // The provider refuses an empty list, so change money and the like leave the field out.
  if (!original) return documents.length ? documents : undefined;
  return [
    ...documents,
    {
      type: 'Transaktion',
      cash_register_export_id: input.clientId,
      // Without a closing the original is part of the one being sent.
      cash_point_closing_export_id: original.closing?.number ?? input.number,
      transaction_export_id: original.id,
    },
  ];
}

function notes(movement: PayloadMovement): string | undefined {
  const paper = movement.original_receipt_number
    ? `Nacherfassung: Papierbeleg ${movement.original_receipt_number}${
        movement.original_time
          ? `, ${movement.original_time.toISOString()}`
          : ''
      }`
    : null;
  const text = [paper, movement.reason].filter(Boolean).join('; ');
  return text ? cut(text, 255) : undefined;
}

/**
 * A signed or started transaction is looked up at the TSE by its id. An unsigned one carries the
 * error text instead (spec, acceptance case 18).
 */
function security(movement: PayloadMovement) {
  const started = !!(movement.tse_data as { start?: unknown } | null)?.start;
  const signed =
    movement.signing_state === 'SIGNED' ||
    (movement.signing_state === 'CANCELLED' && started);
  return signed
    ? { tss_tx_id: movement.id }
    : { error_message: cut(movement.error_text ?? 'TSE ausgefallen', 200) };
}

function transaction(movement: PayloadMovement, input: ClosingPayloadInput) {
  const cancelled = movement.signing_state === 'CANCELLED';
  const lines = cancelled ? [] : movement.lines;
  const tenders = cancelled ? [] : movement.tenders;
  return {
    head: {
      type: cancelled ? 'AVBelegabbruch' : 'Beleg',
      storno: movement.corrects_movement !== null,
      number: movement.number,
      timestamp_start: seconds(movement.started_at),
      timestamp_end: seconds(movement.ended_at ?? movement.started_at),
      user: {
        user_export_id: cut(movement.user_id, 50),
        name: cut(input.userNames.get(movement.user_id) ?? '-', 50),
      },
      references: references(movement, input),
      transaction_export_id: movement.id,
    },
    data: {
      full_amount_incl_vat: euros(sum(tenders)),
      payment_types: paymentTypes(tenders),
      amounts_per_vat_id: amountsPerVatId(lines),
      notes: notes(movement),
      lines: lines.map((line, index) => ({
        business_case: {
          type: BUSINESS_CASES[line.business_case],
          amounts_per_vat_id: amountsPerVatId([line]),
        },
        lineitem_export_id: String(index + 1),
        storno: movement.corrects_movement !== null,
        text: BUSINESS_CASES[line.business_case],
      })),
    },
    security: security(movement),
  };
}

export function closingPayload(input: ClosingPayloadInput) {
  const movements = [...input.movements].sort((a, b) => a.number - b.number);
  const booked = movements.filter((m) => m.signing_state !== 'CANCELLED');
  const lines = booked.flatMap((movement) => movement.lines);
  const tenders = booked.flatMap((movement) => movement.tenders);
  const cash = sum(tenders.filter((tender) => tender.kind === 'CASH'));
  return {
    client_id: input.clientId,
    cash_point_closing_export_id: input.number,
    head: {
      business_date: input.businessDay,
      first_transaction_export_id: movements[0]?.id ?? null,
      last_transaction_export_id: movements.at(-1)?.id ?? null,
      export_creation_date: seconds(input.createdAt),
    },
    cash_statement: {
      business_cases: [...new Set(lines.map((line) => line.business_case))]
        .sort()
        .map((businessCase) => ({
          type: BUSINESS_CASES[businessCase],
          amounts_per_vat_id: amountsPerVatId(
            lines.filter((line) => line.business_case === businessCase),
          ),
        })),
      payment: {
        full_amount: euros(sum(tenders)),
        cash_amount: euros(cash),
        cash_amounts_by_currency: [
          { currency_code: 'EUR', amount: euros(cash) },
        ],
        payment_types: paymentTypes(tenders),
      },
    },
    transactions: movements.map((movement) => transaction(movement, input)),
  };
}
