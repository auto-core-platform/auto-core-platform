/** Wording and formatting of the Kaufvertrag, shared by the document builder and the legacy layout. */
import type { TFunction } from 'i18next';
import { resolveDocumentLanguage } from '../../common/i18n/locale-resolution.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import { snapshotUsesLocalizedPdfResources } from '../../common/i18n/pdf-resource-bundle.js';
import { DOCUMENT_BRAND_DECORATIVE_TEXT_MAX_CODE_POINTS } from '../../document-branding/document-branding-limits.js';
import { contrastRatio } from '../../document-branding/theme-v1.js';
import { letterheadBranding } from '../../pdf-typst/typst-document.js';
import type { KaufvertragSnapshot } from './kaufvertrag-snapshot.js';

const DEFAULT_PRIMARY = '#1d4ed8';
const DEFAULT_SECONDARY = '#0f172a';
const DEFAULT_TEXT_COLOR = '#0f172a';
const GARANTIE_BACKGROUND = '#f8fafc';
const MIN_HEADING_CONTRAST = 4.5;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** `YYYY-MM-DD` to `DD.MM.YYYY`. */
export function formatDeDay(isoDay: string): string {
  const [year, month, day] = isoDay.split('-');
  return `${day}.${month}.${year}`;
}

/** Purchase price in German notation, for example `18.500,00 €`. */
export function formatDeEuro(amount: string): string {
  const formatted = new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount));
  return `${formatted} €`;
}

function safeColor(value: string, fallback: string): string {
  return HEX_COLOR.test(value) ? value : fallback;
}

/** The frozen brand colours; unreadable or malformed values fall back. */
export function kaufvertragColors(
  snapshot: Pick<KaufvertragSnapshot, 'branding'>,
): {
  primary: string;
  secondary: string;
} {
  const primary = safeColor(
    snapshot.branding.tokens.primary_color,
    DEFAULT_PRIMARY,
  );
  return {
    primary:
      contrastRatio(primary, GARANTIE_BACKGROUND) >= MIN_HEADING_CONTRAST
        ? primary
        : DEFAULT_TEXT_COLOR,
    secondary: safeColor(
      snapshot.branding.tokens.secondary_color,
      DEFAULT_SECONDARY,
    ),
  };
}

/** Letterhead of a vehicle contract: the logo and the dealership's name, no bands. */
export function contractLetterhead(
  dealershipName: string,
  snapshot: Pick<KaufvertragSnapshot, 'branding'>,
) {
  const colors = kaufvertragColors(snapshot);
  return letterheadBranding({
    tokens: {
      primary_color: colors.primary,
      secondary_color: colors.secondary,
      header_band: 'none',
      footer_band: 'none',
      header_text: [...dealershipName]
        .slice(0, DOCUMENT_BRAND_DECORATIVE_TEXT_MAX_CODE_POINTS)
        .join(''),
      footer_text: '',
    },
    logo: snapshot.branding.logo,
  });
}

type LabelKey =
  | 'titleFull'
  | 'contractNumberLabel'
  | 'contractDateLabel'
  | 'handoverLabel'
  | 'sellerHeading'
  | 'buyerHeading'
  | 'vehicleHeading'
  | 'makeModelLabel'
  | 'vinLabel'
  | 'hsnTsnLabel'
  | 'firstRegistrationLabel'
  | 'mileageLabel'
  | 'colorLabel'
  | 'purchasePriceGrossLabel'
  | 'signatureSeller'
  | 'signatureBuyer';

/** Wording of snapshots frozen before the localised bundle. */
const LEGACY_LABELS: Record<LabelKey, string> = {
  titleFull: 'Kaufvertrag über ein gebrauchtes Kraftfahrzeug',
  contractNumberLabel: 'Vertragsnummer',
  contractDateLabel: 'Vertragsdatum',
  handoverLabel: 'Übergabe',
  sellerHeading: 'Verkäufer',
  buyerHeading: 'Käufer',
  vehicleHeading: 'Fahrzeug',
  makeModelLabel: 'Marke / Modell',
  vinLabel: 'Fahrgestellnummer (FIN)',
  hsnTsnLabel: 'HSN / TSN',
  firstRegistrationLabel: 'Erstzulassung',
  mileageLabel: 'Kilometerstand',
  colorLabel: 'Farbe',
  purchasePriceGrossLabel: 'Kaufpreis (brutto)',
  signatureSeller: 'Verkäufer',
  signatureBuyer: 'Käufer',
};

export type KaufvertragWording = {
  t: TFunction | null;
  label: (key: LabelKey) => string;
};

export function kaufvertragWording(
  snapshot: KaufvertragSnapshot,
): KaufvertragWording {
  const t = snapshotUsesLocalizedPdfResources(snapshot)
    ? createPdfTranslator(resolveDocumentLanguage(snapshot))
    : null;
  return {
    t,
    label: (key) => (t ? t(`kaufvertrag.${key}`) : LEGACY_LABELS[key]),
  };
}

function labelled(
  value: string | null | undefined,
  t: TFunction | null,
  key:
    | 'uidLine'
    | 'taxNumberLine'
    | 'companyBookNumberLine'
    | 'companyBookCourtLine'
    | 'representedByLine',
  legacyPrefix: string,
): string {
  if (!value) return '';
  return t ? t(`kaufvertrag.${key}`, { value }) : `${legacyPrefix}: ${value}`;
}

/** The seller block; the first line is the name. */
export function kaufvertragSellerLines(
  snapshot: KaufvertragSnapshot,
  t: TFunction | null,
): string[] {
  const { seller } = snapshot;
  return [
    seller.name,
    [seller.address_street, seller.address_line2].filter(Boolean).join(', '),
    [seller.address_zip, seller.address_city].filter(Boolean).join(' '),
    labelled(seller.vat_id, t, 'uidLine', 'UID'),
    labelled(seller.tax_number, t, 'taxNumberLine', 'Steuernummer'),
    labelled(
      seller.registration_number,
      t,
      'companyBookNumberLine',
      'Firmenbuchnummer',
    ),
    labelled(
      seller.registration_court,
      t,
      'companyBookCourtLine',
      'Firmenbuchgericht',
    ),
    labelled(seller.representatives, t, 'representedByLine', 'Vertreten durch'),
  ].filter(Boolean);
}

function buyerStatus(
  snapshot: KaufvertragSnapshot,
  t: TFunction | null,
): string {
  if (snapshot.warranty.regime === 'B2B_PER_CONTRACT') {
    return t ? t('kaufvertrag.buyerBusinessCustomer') : 'Unternehmer';
  }
  return t ? t('kaufvertrag.buyerConsumer') : 'Verbraucher';
}

/** The buyer block; the first line is the name. */
export function kaufvertragBuyerLines(
  snapshot: KaufvertragSnapshot,
  t: TFunction | null,
): string[] {
  const { buyer } = snapshot;
  const name =
    buyer.type === 'COMPANY' && buyer.company_name
      ? buyer.company_name
      : `${buyer.first_name} ${buyer.last_name}`.trim();
  const country =
    buyer.address_country && buyer.address_country !== 'AT'
      ? buyer.address_country
      : '';
  return [
    name,
    buyer.address_street ?? '',
    [buyer.address_zip, buyer.address_city].filter(Boolean).join(' '),
    country,
    labelled(buyer.vat_id, t, 'uidLine', 'UID'),
    buyerStatus(snapshot, t),
  ].filter(Boolean);
}

/** Label and value of every vehicle row, the purchase price last. */
export function kaufvertragVehicleRows(
  snapshot: KaufvertragSnapshot,
  label: KaufvertragWording['label'],
): { label: string; value: string }[] {
  const { vehicle, sale } = snapshot;
  const row = (key: LabelKey, value: string) => ({ label: label(key), value });
  return [
    row('makeModelLabel', `${vehicle.make} ${vehicle.model}`),
    row('vinLabel', vehicle.vin),
    row(
      'hsnTsnLabel',
      [vehicle.hsn, vehicle.tsn].filter(Boolean).join(' / ') || '–',
    ),
    row(
      'firstRegistrationLabel',
      vehicle.first_registration_date
        ? formatDeDay(vehicle.first_registration_date)
        : '–',
    ),
    row(
      'mileageLabel',
      vehicle.mileage !== null
        ? `${vehicle.mileage.toLocaleString('de-DE')} km`
        : '–',
    ),
    row('colorLabel', vehicle.color ?? '–'),
    row('purchasePriceGrossLabel', formatDeEuro(sale.sale_price_eur)),
  ];
}

export type KaufvertragWarrantyText = {
  heading: string;
  paragraphs: string[];
  presumption: { heading: string; text: string } | null;
};

/** The statutory warranty wording of the frozen regime (German is authoritative). */
export function kaufvertragWarrantyText(
  snapshot: KaufvertragSnapshot,
): KaufvertragWarrantyText {
  const { warranty } = snapshot;
  if (warranty.regime === 'B2B_PER_CONTRACT') {
    return {
      heading: 'Gewährleistung',
      paragraphs: [
        'Unternehmergeschäft: Die Gewährleistung richtet sich nach dem Vertrag.',
      ],
      presumption: null,
    };
  }
  const wording =
    warranty.regime === 'CONSUMER_SHORTENED'
      ? 'Verbrauchergeschäft: Die Gewährleistungsfrist wurde individuell auf ein Jahr ab Übergabe verkürzt. Die Erstzulassung liegt mehr als ein Jahr vor der Übergabe.'
      : 'Verbrauchergeschäft: Es gilt die gesetzliche Gewährleistungsfrist: zwei Jahre ab Übergabe.';
  const endsOn = warranty.base_ends_on
    ? formatDeDay(warranty.base_ends_on)
    : '–';
  return {
    heading: 'Gewährleistung (gesetzlich)',
    paragraphs: [
      wording,
      `Das Ende der Gewährleistungsfrist ist der ${endsOn}.`,
    ],
    presumption: warranty.presumption_ends_on
      ? {
          heading:
            'Hinweis zur Vermutungsfrist (Rechercheangabe, keine Rechtsberatung):',
          text: `Zeigt sich innerhalb eines Jahres ab Übergabe ein Mangel, wird vermutet, dass er bereits bei Übergabe vorlag. Vermutungsfrist bis ${formatDeDay(warranty.presumption_ends_on)}.`,
        }
      : null,
  };
}

export const KAUFVERTRAG_GARANTIE_HEADING = 'Freiwillige Garantie';
export const KAUFVERTRAG_GARANTIE_NOTE =
  'Zusätzliche freiwillige Zusage des Verkäufers, nicht Teil der gesetzlichen Gewährleistung.';

export function kaufvertragGarantieDuration(months: number): string {
  return `Dauer: ${months} Monate ab Übergabe`;
}
