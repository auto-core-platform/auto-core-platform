import { createHash } from 'node:crypto';
import { isWarrantyClaimContentEditable } from './warranty-claim.rules.js';
import { claimShortfall, isPartlyApproved } from './warranty-claim.partial.js';
import { DOCUMENT_BRAND_DECORATIVE_TEXT_MAX_CODE_POINTS } from '../document-branding/document-branding-limits.js';
import { formatViennaDateTime } from '../common/i18n/vienna-date-time.js';
import {
  imageFromDataUrl,
  isoDay,
  letterheadBranding,
  type TypstBlock,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import {
  DEFAULT_PRIMARY,
  DEFAULT_SECONDARY,
  LINE_TYPE_LABELS,
  statusText,
  TYPE_TITLES,
  formatDay,
  formatDeEuro,
  formatOdometer,
  formatQuantity,
  formatTimestamp,
  safeColor,
  type WarrantyClaimPdfContent,
} from './warranty-claim-pdf.content.js';

/** Header and footer text are bounded; the full seller identity is in the body. */
const decorative = (value: string): string =>
  [...value.replace(/\s+/g, ' ').replace(/[<>{}$]/g, '')]
    .slice(0, DOCUMENT_BRAND_DECORATIVE_TEXT_MAX_CODE_POINTS)
    .join('');

const freeText = (value: string | null): TypstBlock => ({
  type: 'text',
  text: value || '–',
  style: value ? 'normal' : 'muted',
});

function linesBlocks({ claim }: WarrantyClaimPdfContent): TypstBlock[] {
  if (claim.lines.length === 0) {
    return [
      { type: 'text', text: 'Keine Positionen zugeordnet.', style: 'muted' },
    ];
  }
  return [
    {
      type: 'table',
      columns: [
        { label: 'Art', width_mm: 20, align: 'left' },
        { label: 'Nummer', width_mm: 30, align: 'left' },
        { label: 'Bezeichnung', width_mm: null, align: 'left' },
        { label: 'Menge', width_mm: 16, align: 'right' },
        { label: 'Einzelpreis', width_mm: 24, align: 'right' },
        { label: 'Netto', width_mm: 24, align: 'right' },
      ],
      rows: claim.lines.map((line) => ({
        cells: [
          LINE_TYPE_LABELS[line.lineType],
          line.itemNo,
          line.description,
          formatQuantity(line.quantity),
          formatDeEuro(line.unitPrice),
          formatDeEuro(line.netAmount),
        ],
      })),
    },
    {
      type: 'totals',
      rows: [
        {
          label: 'Summe der Positionen (netto)',
          value: formatDeEuro(claim.linesNetAmount),
          strong: true,
        },
      ],
    },
  ];
}

function partyColumns(content: WarrantyClaimPdfContent): TypstBlock {
  const { order, seller } = content;
  const vehicleName = `${order.vehicle.make} ${order.vehicle.model}`.trim();
  return {
    type: 'columns',
    columns: [
      [
        { type: 'section', text: 'Fahrzeug' },
        {
          type: 'fields',
          rows: [
            { label: 'Marke / Modell', value: vehicleName },
            {
              label: 'Fahrgestellnummer (FIN)',
              value: order.vehicle.vin ?? '–',
            },
            { label: 'Kennzeichen', value: order.vehicle.plate ?? '–' },
            {
              label: 'Kilometerstand bei Annahme',
              value: formatOdometer(order.odometer),
            },
          ],
        },
      ],
      [
        { type: 'section', text: 'Werkstatt' },
        { type: 'text', text: seller.name, style: 'strong' },
        {
          type: 'text',
          text: [
            ...seller.addressLines,
            ...(seller.vatId ? [`UID: ${seller.vatId}`] : []),
          ].join('\n'),
        },
      ],
    ],
    widths: [3, 2],
  };
}

/** AUT-4229: the promised amount and what is left open. Who bears it stays internal. */
function promisedRows(
  claim: WarrantyClaimPdfContent['claim'],
): Array<{ label: string; value: string }> {
  if (!isPartlyApproved(claim)) return [];
  const shortfall = claimShortfall(
    claim.claimedAmountNet,
    claim.approvedAmountNet,
  )!;
  return [
    {
      label: 'Zugesagter Betrag (netto)',
      value: formatDeEuro(claim.approvedAmountNet!),
    },
    { label: 'Differenz (netto)', value: formatDeEuro(shortfall.toFixed(2)) },
  ];
}

function claimFields({ claim }: WarrantyClaimPdfContent): TypstBlock {
  return {
    type: 'fields',
    rows: [
      {
        label: 'Beantragter Betrag (netto)',
        value: claim.claimedAmountNet
          ? formatDeEuro(claim.claimedAmountNet)
          : '–',
      },
      ...promisedRows(claim),
      {
        label: 'Referenz beim Hersteller',
        value: claim.externalReference ?? '–',
      },
      { label: 'Eingereicht am', value: formatTimestamp(claim.submittedAt) },
      { label: 'Entscheidung am', value: formatDay(claim.decisionDate) },
      { label: 'Entscheidungsnotiz', value: claim.decisionNote || '–' },
      { label: 'Abgeschlossen am', value: formatTimestamp(claim.closedAt) },
    ],
  };
}

export function buildWarrantyClaimDocument(
  tenantId: string,
  content: WarrantyClaimPdfContent,
): TypstDocument {
  const { claim, order, seller, tokens } = content;
  const logo = imageFromDataUrl('logo', content.logoDataUrl);
  const sellerText = decorative(seller.name);
  return {
    logoPng: logo?.bytes,
    // Complaint, cause and lines are frozen once the claim leaves DRAFT.
    substituteUnsupported: !isWarrantyClaimContentEditable(claim.status),
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: 'de',
      title: `${TYPE_TITLES[claim.type]} ${order.orderNumber}`,
      issued_on: isoDay(content.generatedAt),
      footer: { label: `Auftrag ${order.orderNumber}`, page_numbers: true },
      watermark: null,
      branding: letterheadBranding({
        tokens: {
          primary_color: safeColor(tokens.primaryColor, DEFAULT_PRIMARY),
          secondary_color: safeColor(tokens.secondaryColor, DEFAULT_SECONDARY),
          header_band: 'none',
          footer_band: 'none',
          header_text: sellerText,
          footer_text: sellerText,
        },
        logo: logo
          ? { sha256: createHash('sha256').update(logo.bytes).digest('hex') }
          : null,
      }),
      blocks: [
        { type: 'title', text: TYPE_TITLES[claim.type] },
        {
          type: 'text',
          text: `Auftrag ${order.orderNumber} · Status: ${statusText(claim)} · Stand ${formatViennaDateTime(content.generatedAt)}`,
          style: 'muted',
        },
        partyColumns(content),
        { type: 'section', text: 'Reklamation' },
        freeText(claim.complaint),
        { type: 'section', text: 'Ursache und Abhilfe' },
        freeText(claim.causeCorrection),
        { type: 'section', text: 'Betroffene Positionen' },
        ...linesBlocks(content),
        { type: 'section', text: 'Antrag' },
        claimFields(content),
      ],
    },
  };
}
