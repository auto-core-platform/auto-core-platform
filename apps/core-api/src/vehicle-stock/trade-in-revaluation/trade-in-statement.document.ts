import {
  isoDay,
  plainBranding,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import {
  formatDeDay,
  formatDeEuro,
} from '../kaufvertrag/kaufvertrag-pdf.content.js';

/** Everything the statement prints; the invoice figures come from the invoice itself. */
export type TradeInStatementFacts = {
  invoiceNumber: string;
  invoiceDate: string;
  statementDate: Date;
  dealer: string;
  customer: string;
  vehicle: string;
  invoiceTotal: string;
  /** The trade-in value as printed on the invoice. */
  printedValue: string;
  /** Zero when the car was taken out. */
  agreedValue: string;
  otherPayments: string;
  openAmount: string;
  reason: string;
  loan: { bank: string | null; to_bank: string; remainder: string } | null;
};

/** AUT-4602: the new open amount of an invoice whose printed trade-in value is out of date. German. */
export function buildTradeInStatementDocument(
  tenantId: string,
  facts: TradeInStatementFacts,
): TypstDocument {
  const money = (label: string, amount: string, strong = false) => ({
    label,
    value: formatDeEuro(amount),
    strong,
  });
  const loanText = facts.loan
    ? `Offene Finanzierung${facts.loan.bank ? ` (${facts.loan.bank})` : ''}: ${formatDeEuro(facts.loan.to_bank)} an die Bank, Rest ${formatDeEuro(facts.loan.remainder)}.`
    : null;
  return {
    logoPng: undefined,
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: 'de',
      title: facts.invoiceNumber,
      issued_on: isoDay(facts.statementDate),
      footer: {
        label: `${facts.dealer.slice(0, 200)} · Rechnung ${facts.invoiceNumber}`,
        page_numbers: true,
      },
      watermark: null,
      branding: plainBranding(),
      blocks: [
        { type: 'title', text: 'Aufstellung zum offenen Betrag' },
        {
          type: 'text',
          text: `zur Rechnung ${facts.invoiceNumber} vom ${formatDeDay(facts.invoiceDate)}`,
          style: 'muted',
        },
        {
          type: 'fields',
          label_width_mm: 55,
          rows: [
            { label: 'Autohaus', value: facts.dealer },
            { label: 'Kunde', value: facts.customer },
            { label: 'Inzahlungnahme', value: facts.vehicle },
            {
              label: 'Stand',
              value: formatDeDay(isoDay(facts.statementDate)),
            },
          ],
        },
        {
          type: 'totals',
          rows: [
            money('Rechnungsbetrag', facts.invoiceTotal),
            money('Inzahlungnahme laut Rechnung', facts.printedValue),
            money('Inzahlungnahme neu', facts.agreedValue),
            money('Weitere Zahlungen', facts.otherPayments),
            money('Offener Betrag', facts.openAmount, true),
          ],
        },
        { type: 'text', text: `Grund: ${facts.reason}` },
        ...(loanText ? [{ type: 'text' as const, text: loanText }] : []),
        {
          type: 'text',
          text: 'Die Rechnung und die darin ausgewiesene Umsatzsteuer bleiben unverändert.',
          style: 'small',
        },
      ],
    },
  };
}
