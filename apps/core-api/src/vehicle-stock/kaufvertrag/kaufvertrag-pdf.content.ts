/** Wording and formatting of the Kaufvertrag, shared by the document builder and the legacy layout. */
import type { TFunction } from 'i18next';
import { resolveDocumentLanguage } from '../../common/i18n/locale-resolution.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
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
  | 'plateLabel'
  | 'mileageLabel'
  | 'colorLabel'
  | 'previousOwnersLabel'
  | 'previousOwnersUnknown'
  | 'pickerlLabel'
  | 'inspectionLabel'
  | 'handoverItemsLabel'
  | 'signatureSeller'
  | 'signatureBuyer';

export type KaufvertragWording = {
  t: TFunction;
  label: (key: LabelKey) => string;
};

export function kaufvertragWording(
  snapshot: KaufvertragSnapshot,
): KaufvertragWording {
  const t = createPdfTranslator(resolveDocumentLanguage(snapshot));
  return { t, label: (key) => t(`kaufvertrag.${key}`) };
}

function labelled(
  value: string | null | undefined,
  t: TFunction,
  key:
    | 'uidLine'
    | 'vatIdLineDe'
    | 'registrationNumberLineDe'
    | 'registrationCourtLineDe'
    | 'taxNumberLine'
    | 'companyBookNumberLine'
    | 'companyBookCourtLine'
    | 'representedByLine',
): string {
  return value ? t(`kaufvertrag.${key}`, { value }) : '';
}

/** The seller block; the first line is the name. */
export function kaufvertragSellerLines(
  snapshot: KaufvertragSnapshot,
  t: TFunction,
): string[] {
  const { seller } = snapshot;
  const german = snapshot.contract.country === 'DE';
  return [
    seller.name,
    [seller.address_street, seller.address_line2].filter(Boolean).join(', '),
    [seller.address_zip, seller.address_city].filter(Boolean).join(' '),
    labelled(seller.vat_id, t, german ? 'vatIdLineDe' : 'uidLine'),
    labelled(seller.tax_number, t, 'taxNumberLine'),
    labelled(
      seller.registration_number,
      t,
      german ? 'registrationNumberLineDe' : 'companyBookNumberLine',
    ),
    labelled(
      seller.registration_court,
      t,
      german ? 'registrationCourtLineDe' : 'companyBookCourtLine',
    ),
    labelled(seller.representatives, t, 'representedByLine'),
  ].filter(Boolean);
}

/** The country written out, only when the buyer lives outside the seller's country. */
function buyerCountry(snapshot: KaufvertragSnapshot): string {
  const code = snapshot.buyer.address_country?.trim();
  if (!code || code === snapshot.seller.country_iso) return '';
  if (!/^[A-Za-z]{2}$/.test(code)) return code;
  const names = new Intl.DisplayNames([resolveDocumentLanguage(snapshot)], {
    type: 'region',
  });
  return names.of(code.toUpperCase()) ?? code;
}

/** The buyer block; the first line is the name. */
export function kaufvertragBuyerLines(
  snapshot: KaufvertragSnapshot,
  t: TFunction,
): string[] {
  const { buyer } = snapshot;
  const name =
    buyer.type === 'COMPANY' && buyer.company_name
      ? buyer.company_name
      : `${buyer.first_name} ${buyer.last_name}`.trim();
  return [
    name,
    buyer.address_street ?? '',
    [buyer.address_zip, buyer.address_city].filter(Boolean).join(' '),
    buyerCountry(snapshot),
    labelled(
      buyer.vat_id,
      t,
      snapshot.contract.country === 'DE' ? 'vatIdLineDe' : 'uidLine',
    ),
    t(
      snapshot.warranty.regime === 'B2B_PER_CONTRACT'
        ? 'kaufvertrag.buyerBusinessCustomer'
        : 'kaufvertrag.buyerConsumer',
    ),
  ].filter(Boolean);
}

/** Label and value of every row of the sold vehicle. */
export function kaufvertragVehicleRows(
  snapshot: KaufvertragSnapshot,
  label: KaufvertragWording['label'],
): { label: string; value: string }[] {
  const { vehicle, contract } = snapshot;
  const german = contract.country === 'DE';
  const row = (key: LabelKey, value: string) => ({ label: label(key), value });
  const validUntil = contract.pickerl_valid_until;
  return [
    row('makeModelLabel', `${vehicle.make} ${vehicle.model}`),
    row('vinLabel', vehicle.vin),
    ...(german
      ? [
          row(
            'hsnTsnLabel',
            [vehicle.hsn, vehicle.tsn].filter(Boolean).join(' / ') || '–',
          ),
        ]
      : []),
    row(
      'firstRegistrationLabel',
      vehicle.first_registration_date
        ? formatDeDay(vehicle.first_registration_date)
        : '–',
    ),
    ...(contract.plate ? [row('plateLabel', contract.plate)] : []),
    row(
      'mileageLabel',
      vehicle.mileage !== null
        ? `${vehicle.mileage.toLocaleString('de-DE')} km`
        : '–',
    ),
    row('colorLabel', vehicle.color ?? '–'),
    row(
      'previousOwnersLabel',
      contract.previous_owner_count?.toString() ??
        label('previousOwnersUnknown'),
    ),
    row(
      german ? 'inspectionLabel' : 'pickerlLabel',
      validUntil ? validUntil.split('-').reverse().join('/') : '–',
    ),
    row('handoverItemsLabel', contract.handover_items ?? '–'),
  ];
}
