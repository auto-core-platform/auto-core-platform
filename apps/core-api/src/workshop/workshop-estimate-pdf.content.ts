/** Wording and figures of the estimate, used by the document builder. */
import type { WorkshopLineItemType } from '@prisma/client';
import type { TFunction } from 'i18next';
import { resolveDocumentLanguage } from '../common/i18n/locale-resolution.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { snapshotUsesLocalizedPdfResources } from '../common/i18n/pdf-resource-bundle.js';
import { buildRecipientName } from '../customer/customer-salutation.js';
import { formatAddressCountry } from '../invoices/format-address-country.js';
import {
  formatWorkshopEstimateDate,
  formatWorkshopEstimateValidUntil,
  type WorkshopEstimateSnapshot,
} from './workshop-estimate-snapshot.js';
import type { WorkshopEstimateLine } from './workshop-estimate-lines.helpers.js';
import {
  hidesLineDiscount,
  netUnitPrice,
} from './workshop-estimate-lines.helpers.js';

const LEGACY_LINE_TYPE_LABEL: Record<WorkshopLineItemType, string> = {
  LABOR: 'Arbeitsleistung',
  PART: 'Ersatzteil',
  FEE: 'Nebenleistung',
};

const ESTIMATE_LINE_TYPE_KEY: Record<
  WorkshopLineItemType,
  'estimate.lineTypeLabor' | 'estimate.lineTypePart' | 'estimate.lineTypeFee'
> = {
  LABOR: 'estimate.lineTypeLabor',
  PART: 'estimate.lineTypePart',
  FEE: 'estimate.lineTypeFee',
};

export function resolveEstimatePdfTranslator(
  snapshot: WorkshopEstimateSnapshot,
): TFunction | null {
  if (!snapshotUsesLocalizedPdfResources(snapshot)) {
    return null;
  }
  return createPdfTranslator(resolveDocumentLanguage(snapshot));
}

const MONEY_FORMAT = new Intl.NumberFormat('de-AT', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const DECIMAL_FORMAT = new Intl.NumberFormat('de-AT', {
  maximumFractionDigits: 3,
});

/** Display only: the money values are already rounded strings from the frozen snapshot. */
function formatEstimateMoney(value: string): string {
  return `${MONEY_FORMAT.format(Number(value))} €`;
}

function formatEstimateRate(value: string): string {
  return `${DECIMAL_FORMAT.format(Number(value))} %`;
}

export function estimateTitle(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): { title: string; versionLine: string } {
  const { document } = snapshot;
  const version = t
    ? t('estimate.versionLabel', { version: document.version })
    : `Version ${document.version}`;
  return {
    title: t ? t('estimate.title') : document.title,
    versionLine: `${document.estimate_number} · ${version}`,
  };
}

export function estimateMetaRows(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): { label: string; value: string }[] {
  // AUT-3884: versions with an English translation write the month out in English. Older ones keep
  // their printed form. The long English form names the time zone itself, so it takes no suffix.
  const dateLocale = snapshot.legal_en
    ? resolveDocumentLanguage(snapshot)
    : 'de';
  const timeSuffix = t ? t('estimate.validUntilTimeSuffix') : ' Uhr';
  const suffix = dateLocale === 'en' ? '' : timeSuffix;
  const { odometer, order_number, service_advisor } = snapshot.order;
  return [
    {
      label: t ? t('estimate.dateLabel') : 'Datum',
      value: formatWorkshopEstimateDate(
        new Date(snapshot.document.issued_at),
        dateLocale,
      ),
    },
    {
      label: t ? t('estimate.validUntilLabel') : 'Gültig bis',
      value: `${formatWorkshopEstimateValidUntil(new Date(snapshot.document.valid_until), dateLocale)}${suffix}`,
    },
    { label: t ? t('estimate.orderLabel') : 'Auftrag', value: order_number },
    ...(service_advisor
      ? [
          {
            label: t ? t('estimate.contactLabel') : 'Ansprechpartner',
            value: service_advisor,
          },
        ]
      : []),
    {
      label: t ? t('estimate.odometerLabel') : 'Kilometerstand',
      value:
        odometer === null
          ? '—'
          : `${new Intl.NumberFormat('de-AT').format(odometer)} km`,
    },
  ];
}

export type EstimateParty = { title: string; lines: string[] };

const present = (lines: Array<string | null | undefined>): string[] =>
  lines.filter((line): line is string => Boolean(line && line.trim()));

function sellerParty(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): EstimateParty {
  const { seller } = snapshot;
  const taxLine = () => {
    if (seller.vat_id) {
      return t
        ? t('estimate.uidLine', { value: seller.vat_id })
        : `UID: ${seller.vat_id}`;
    }
    if (!seller.tax_number) return null;
    return t
      ? t('estimate.taxNumberLine', { value: seller.tax_number })
      : `Steuernummer: ${seller.tax_number}`;
  };
  const phoneLine = () => {
    if (!seller.phone) return null;
    return t
      ? t('estimate.phoneLine', { phone: seller.phone })
      : `Tel.: ${seller.phone}`;
  };
  return {
    title: t ? t('estimate.providerLabel') : 'Anbieter',
    lines: present([
      seller.name,
      seller.address_street,
      seller.address_line2,
      [seller.address_zip, seller.address_city].filter(Boolean).join(' '),
      taxLine(),
      phoneLine(),
      seller.email,
    ]),
  };
}

function customerParty(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): EstimateParty {
  const { customer, seller } = snapshot;
  const language = resolveDocumentLanguage(snapshot);
  const name =
    customer.type === 'COMPANY'
      ? [customer.first_name, customer.last_name].filter(Boolean).join(' ')
      : buildRecipientName(customer, language);
  const vatLine = () => {
    if (!customer.vat_id) return null;
    return t
      ? t('estimate.uidLine', { value: customer.vat_id })
      : `UID: ${customer.vat_id}`;
  };
  return {
    title: t ? t('estimate.customerLabel') : 'Kunde',
    lines: present([
      customer.company_name,
      name,
      customer.address_street,
      [customer.address_zip, customer.address_city].filter(Boolean).join(' '),
      formatAddressCountry(
        customer.address_country,
        seller.country_iso,
        language,
      ),
      vatLine(),
      customer.email,
      customer.phone,
    ]),
  };
}

function vehicleParty(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): EstimateParty {
  const { vehicle } = snapshot;
  const line = (
    value: string | number | null,
    localized: (translate: TFunction) => string,
    legacy: string,
  ) => (!value ? null : t ? localized(t) : legacy);
  return {
    title: t ? t('estimate.vehicleLabel') : 'Fahrzeug',
    lines: present([
      [vehicle.make, vehicle.model].filter(Boolean).join(' '),
      line(
        vehicle.year,
        (tr) => tr('estimate.yearLabel', { year: vehicle.year }),
        `Baujahr ${vehicle.year}`,
      ),
      line(
        vehicle.plate,
        (tr) => tr('estimate.plateLine', { plate: vehicle.plate }),
        `Kennzeichen: ${vehicle.plate}`,
      ),
      line(
        vehicle.vin,
        (tr) => tr('estimate.vinLine', { vin: vehicle.vin }),
        `FIN: ${vehicle.vin}`,
      ),
    ]),
  };
}

export function estimateParties(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): EstimateParty[] {
  return [
    sellerParty(snapshot, t),
    customerParty(snapshot, t),
    vehicleParty(snapshot, t),
  ];
}

export function estimateLineHeaders(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): string[] {
  if (snapshot.document.price_display === 'GROSS') {
    return t
      ? [
          t('estimate.lineNoHeader'),
          t('estimate.lineDescriptionHeader'),
          t('estimate.quantityHeader'),
          t('estimate.taxRateHeader'),
          t('estimate.grossAmountHeader'),
        ]
      : ['Nr.', 'Bezeichnung', 'Menge', 'USt', 'Betrag brutto'];
  }
  return t
    ? [
        t('estimate.lineNoHeader'),
        t('estimate.lineDescriptionHeader'),
        t('estimate.quantityHeader'),
        t('estimate.netUnitPriceHeader'),
        t('estimate.taxRateHeader'),
        t('estimate.netAmountHeader'),
      ]
    : [
        'Nr.',
        'Bezeichnung',
        'Menge',
        'Einzelpreis netto',
        'USt',
        'Betrag netto',
      ];
}

export type EstimateLineValues = {
  itemNo: string;
  kind: string;
  description: string;
  /** Quantity, unit price (net display only), tax rate and amount. */
  figures: string[];
};

const UNIT_PRICE_FORMAT = new Intl.NumberFormat('de-AT', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

/** "Rabatt 10 % −32,39 €"; snapshots from before AUT-3889 have no amount and keep the old note. */
function discountNote(
  line: WorkshopEstimateLine,
  grossDisplay: boolean,
  t: TFunction | null,
): string[] {
  const amount = grossDisplay ? line.discount_gross : line.discount_net;
  const percent = line.discount_percent
    ? DECIMAL_FORMAT.format(Number(line.discount_percent))
    : null;
  if (!amount) {
    if (!percent) return [];
    return [
      t ? t('estimate.lineDiscount', { percent }) : `${percent} % Rabatt`,
    ];
  }
  const taken = formatEstimateMoney(amount);
  if (percent) {
    return [
      t
        ? t('estimate.lineDiscountPercent', { percent, amount: taken })
        : `Rabatt ${percent} % −${taken}`,
    ];
  }
  return [
    t
      ? t('estimate.lineDiscountAmount', { amount: taken })
      : `Rabatt −${taken}`,
  ];
}

function fixedPriceNote(
  line: WorkshopEstimateLine,
  t: TFunction | null,
): string {
  if (Number(line.unit_price) === 0) {
    return t ? t('estimate.lineFreeOfCharge') : 'kostenlos';
  }
  return t ? t('estimate.lineFixedPrice') : 'Festpreis';
}

export function estimateLineValues(
  line: WorkshopEstimateLine,
  grossDisplay: boolean,
  t: TFunction | null,
  hideDiscount = false,
): EstimateLineValues {
  const quantity = DECIMAL_FORMAT.format(Number(line.quantity));
  const hours = t ? t('estimate.hoursUnit') : 'Std.';
  // AUT-4352: a fixed price counts units, not hours.
  const quantityText =
    line.type === 'LABOR' && !line.is_fixed_price
      ? `${quantity} ${hours}`
      : quantity;
  const rate = formatEstimateRate(line.tax_rate);
  const hidden = hidesLineDiscount(line, hideDiscount);
  return {
    itemNo: line.item_no,
    kind: t
      ? t(ESTIMATE_LINE_TYPE_KEY[line.type])
      : LEGACY_LINE_TYPE_LABEL[line.type],
    description: [
      line.description,
      ...(line.is_fixed_price && !line.is_free_of_charge
        ? [fixedPriceNote(line, t)]
        : []),
      ...(hidden ? [] : discountNote(line, grossDisplay, t)),
    ].join('\n'),
    figures: estimateFigures(line, {
      quantityText,
      rate,
      grossDisplay,
      hidden,
      t,
    }),
  };
}

function estimateFigures(
  line: WorkshopEstimateLine,
  options: {
    quantityText: string;
    rate: string;
    grossDisplay: boolean;
    hidden: boolean;
    t: TFunction | null;
  },
): string[] {
  const { quantityText, rate, grossDisplay, hidden, t } = options;
  // AUT-4775: a line given away says so where its amount stands.
  const free = line.is_free_of_charge
    ? (t?.('estimate.lineFreeOfCharge') ?? 'kostenlos')
    : null;
  if (grossDisplay) {
    return [quantityText, rate, free ?? formatEstimateMoney(line.gross)];
  }
  const unitPrice = hidden
    ? `${UNIT_PRICE_FORMAT.format(Number(netUnitPrice(line)))} €`
    : formatEstimateMoney(line.unit_price);
  return [
    quantityText,
    free ? '–' : unitPrice,
    rate,
    free ?? formatEstimateMoney(line.net),
  ];
}

export function estimateTotalRows(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): { label: string; value: string; strong?: boolean }[] {
  const { total_net, total_tax, total_gross, rounding_amount } =
    snapshot.totals;
  const row = (label: string, amount: string) => ({
    label,
    value: formatEstimateMoney(amount),
  });
  return [
    row(t ? t('estimate.totalsNetAmount') : 'Nettobetrag', total_net),
    row(t ? t('estimate.totalsTax') : 'Umsatzsteuer', total_tax),
    ...(rounding_amount
      ? [row(t ? t('invoice.roundingLabel') : 'Rundung', rounding_amount)]
      : []),
    {
      ...row(
        t ? t('estimate.totalsGross') : 'Gesamtbetrag brutto',
        total_gross,
      ),
      strong: true,
    },
  ];
}

export function estimateTaxBreakdown(
  snapshot: WorkshopEstimateSnapshot,
  t: TFunction | null,
): { headers: string[]; rows: string[][] } {
  return {
    headers: [
      t ? t('estimate.taxBreakdownRateHeader') : 'USt-Satz',
      t ? t('estimate.taxBreakdownNetHeader') : 'Netto',
      t ? t('estimate.taxBreakdownTaxHeader') : 'USt',
      t ? t('estimate.taxBreakdownGrossHeader') : 'Brutto',
    ],
    rows: snapshot.totals.tax_breakdown.map((bucket) => [
      formatEstimateRate(bucket.rate),
      formatEstimateMoney(bucket.net),
      formatEstimateMoney(bucket.tax),
      formatEstimateMoney(bucket.gross),
    ]),
  };
}

export function estimateFooterLabel(
  snapshot: WorkshopEstimateSnapshot,
): string {
  const { document } = snapshot;
  return `${document.title} ${document.estimate_number} · Version ${document.version}`;
}
