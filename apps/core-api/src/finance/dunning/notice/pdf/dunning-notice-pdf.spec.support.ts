import { DEFAULT_DUNNING_LEVELS } from '../../dunning.constants.js';
import type { DunningNoticeSnapshot } from '../dunning-notice.snapshot.js';

/** The text a tenant that never edited its levels freezes into the notice. */
const defaultText = (level: number, language: 'de' | 'en'): string => {
  const entry = DEFAULT_DUNNING_LEVELS.find((it) => it.level === level);
  if (!entry) throw new Error(`No default dunning level ${level}`);
  return entry[`text_${language}`];
};

/** A synthetic notice with two invoices; level 0 never carries a fee. */
export function dunningSnapshot(
  level: number,
  language: 'de' | 'en' = 'de',
): DunningNoticeSnapshot {
  const fee = level > 0 ? '12.00' : null;
  return {
    schema_version: 2,
    notice_number: 'MA-2026-0007',
    notice_date: '2026-05-04',
    new_deadline: '2026-05-11',
    level,
    language,
    text: defaultText(level, language),
    customer: {
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Erika',
      last_name: 'Muster',
      email: null,
      phone: null,
      vat_id: null,
      address_street: 'Ring 1',
      address_city: 'Wien',
      address_zip: '1010',
      address_country: 'AT',
    },
    seller: {
      name: 'Testwerkstatt GmbH',
      country_iso: 'AT',
      address_street: 'Werkgasse 5',
      address_line2: null,
      address_zip: '8010',
      address_city: 'Graz',
      tax_number: null,
      vat_id: 'ATU12345678',
      iban: 'AT611904300234573201',
      bic: 'BKAUATWW',
      bank_name: 'Testbank',
      email: 'buero@testwerkstatt.example',
      phone: '+43 316 000000',
      registration_number: 'FN 123456a',
      registration_court: 'LG Graz',
      representatives: null,
    },
    branding: { profile_id: null, profile_revision: 0, logo_asset_id: null },
    positions: [
      {
        invoice_id: 'inv-1',
        invoice_number: 'RE-2026-0001',
        invoice_date: '2026-03-02',
        due_date: '2026-03-16',
        level,
        outstanding: '1200.00',
        fee,
      },
      {
        invoice_id: 'inv-2',
        invoice_number: 'RE-2026-0002',
        invoice_date: '2026-03-09',
        due_date: '2026-03-23',
        level,
        outstanding: '80.50',
        fee: null,
      },
    ],
    outstanding_total: '1280.50',
    fee,
    total: level > 0 ? '1292.50' : '1280.50',
  };
}
