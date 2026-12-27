/**
 * AUT-4491: the printed closing and intermediate report, A4. German like the register receipt.
 */
import {
  isoDay,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import { euro } from '../payment/register-receipt.document.js';
import type { CashClosingDto, CashReportDto } from './cash-closing.dto.js';
import type { ClosingTotals } from './closing-figures.js';

const BUSINESS_CASES: Record<string, string> = {
  FORDERUNGSAUFLOESUNG: 'Rechnungen',
  GELDTRANSIT: 'Geldtransit',
  AUSZAHLUNG: 'Ausgaben',
  PRIVATEINLAGE: 'Privateinlagen',
  PRIVATENTNAHME: 'Privatentnahmen',
  EINZAHLUNG: 'Sonstige Einnahmen',
  DIFFERENZ_SOLL_IST: 'Kassendifferenz',
  ANZAHLUNGSEINSTELLUNG: 'Anzahlungen',
};

function when(value: string): string {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

const line = (text: string): TypstBlock => ({ type: 'text', text });

const amounts = (rows: [string, string][]): TypstBlock => ({
  type: 'totals',
  rows: rows.map(([label, value]) => ({ label, value: euro(value) })),
});

function totalBlocks(totals: ClosingTotals): TypstBlock[] {
  return [
    { type: 'rule' },
    line('Zahlarten'),
    amounts([
      ['Bar', totals.cash],
      ['Karte', totals.card],
    ]),
    line('Geschäftsfälle'),
    amounts(
      totals.businessCases.map((row) => [
        BUSINESS_CASES[row.businessCase] ?? row.businessCase,
        row.amount,
      ]),
    ),
    line('Bediener (bar / Karte)'),
    {
      type: 'fields',
      rows: totals.users.map((user) => ({
        label: user.name ?? 'Unbekannt',
        value: `${euro(user.cash)} / ${euro(user.card)}`,
      })),
    },
    { type: 'rule' },
    line(
      `Bewegungen: ${totals.movementCount}, abgebrochen: ${totals.cancelledCount}, ohne TSE-Signatur: ${totals.unsignedCount}`,
    ),
  ];
}

function document(
  tenantId: string,
  title: string,
  issuedOn: Date,
  blocks: TypstBlock[],
): TypstDocument {
  return {
    substituteUnsupported: true,
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: 'de',
      title,
      issued_on: isoDay(issuedOn),
      footer: { label: title, page_numbers: true },
      watermark: null,
      branding: plainBranding(),
      blocks: [{ type: 'title', text: title }, ...blocks],
    },
  };
}

function terminalBlocks(closing: CashClosingDto): TypstBlock[] {
  if (closing.terminalTotal === null) return [];
  return [
    line('Kartenterminal'),
    amounts([
      ['Terminal', closing.terminalTotal],
      ['Differenz', closing.terminalDifference ?? '0'],
    ]),
    ...(closing.terminalNote ? [line(`Notiz: ${closing.terminalNote}`)] : []),
    ...(closing.terminalResolutionNote
      ? [line(`Geklärt: ${closing.terminalResolutionNote}`)]
      : []),
  ];
}

const SECOND_PERSON = {
  NOT_NEEDED: null,
  OPEN: 'Zweite Person offen',
  CONFIRMED: 'Zweite Person',
} as const;

export function buildClosingDocument(
  tenantId: string,
  registerName: string,
  closing: CashClosingDto,
): TypstDocument {
  const second = SECOND_PERSON[closing.secondPerson];
  return document(
    tenantId,
    `Kassenabschluss Nr. ${closing.number}`,
    new Date(closing.periodEnd),
    [
      {
        type: 'fields',
        rows: [
          { label: 'Kasse', value: registerName },
          { label: 'Von', value: when(closing.periodStart) },
          { label: 'Bis', value: when(closing.periodEnd) },
          ...(closing.userName
            ? [{ label: 'Gezählt von', value: closing.userName }]
            : []),
        ],
      },
      amounts([
        ['Anfangsbestand', closing.openingCash],
        ['Soll', closing.expectedCash],
        ['Gezählt', closing.countedCash],
        ['Differenz', closing.difference],
      ]),
      ...(closing.differenceNote
        ? [line(`Notiz: ${closing.differenceNote}`)]
        : []),
      ...(second
        ? [
            line(
              closing.confirmedByName
                ? `${second}: ${closing.confirmedByName}`
                : second,
            ),
          ]
        : []),
      ...terminalBlocks(closing),
      ...totalBlocks(closing.totals),
    ],
  );
}

export function buildReportDocument(
  tenantId: string,
  registerName: string,
  report: CashReportDto,
  now: Date,
): TypstDocument {
  return document(tenantId, 'Zwischenbericht', now, [
    {
      type: 'fields',
      rows: [
        { label: 'Kasse', value: registerName },
        { label: 'Stand', value: when(now.toISOString()) },
      ],
    },
    amounts([
      ['Anfangsbestand', report.openingCash],
      ['Soll', report.expectedCash],
    ]),
    ...totalBlocks(report.totals),
  ]);
}
