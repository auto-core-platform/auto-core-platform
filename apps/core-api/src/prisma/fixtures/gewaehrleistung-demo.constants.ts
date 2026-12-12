import { addIsoDays } from '../../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';

export type DemoGewaehrleistungCase = {
  saleNumber: string;
  vin: string;
  email: string;
  make: string;
  model: string;
  year: number;
  salePrice: number;
  purchasePrice: number;
  /** Basisfrist end relative to today (Europe/Vienna); `null` for the B2B sale without a Frist. */
  endsInDays: number | null;
  shortened: boolean;
  site: 'main' | 'grz';
  cancelled: boolean;
};

/**
 * AUT-1779: Gewährleistung demo cases. Dates are derived from "today" (see demoGewaehrleistungDates), so the due list
 * always has cases for the 30/60/90 day windows, one ending today and one that ended yesterday.
 */
export const DEMO_GEWAHRLEISTUNG_CASES: readonly DemoGewaehrleistungCase[] = [
  {
    saleNumber: 'DEMO-GW-2Y',
    vin: 'WARRANTYDEMO00001',
    email: 'demo.gewaehrleistung.2y@example.at',
    make: 'Volkswagen',
    model: 'Golf Variant',
    year: 2019,
    salePrice: 18_900,
    purchasePrice: 15_000,
    endsInDays: 45,
    shortened: false,
    site: 'main',
    cancelled: false,
  },
  {
    saleNumber: 'DEMO-GW-1Y',
    vin: 'WARRANTYDEMO00002',
    email: 'demo.gewaehrleistung.1y@example.at',
    make: 'Audi',
    model: 'A4 Avant',
    year: 2021,
    salePrice: 24_500,
    purchasePrice: 19_000,
    endsInDays: 10,
    shortened: true,
    site: 'main',
    cancelled: false,
  },
  {
    saleNumber: 'DEMO-GW-B2B',
    vin: 'WARRANTYDEMO00003',
    email: 'demo.gewaehrleistung.b2b@example.at',
    make: 'Skoda',
    model: 'Octavia Combi',
    year: 2022,
    salePrice: 27_900,
    purchasePrice: 21_000,
    endsInDays: null,
    shortened: false,
    site: 'main',
    cancelled: false,
  },
  {
    saleNumber: 'DEMO-GW-TODAY',
    vin: 'WARRANTYDEMO00004',
    email: 'demo.gewaehrleistung.today@example.at',
    make: 'BMW',
    model: '320d Touring',
    year: 2020,
    salePrice: 26_900,
    purchasePrice: 21_500,
    endsInDays: 0,
    shortened: false,
    site: 'main',
    cancelled: false,
  },
  {
    saleNumber: 'DEMO-GW-80',
    vin: 'WARRANTYDEMO00005',
    email: 'demo.gewaehrleistung.80@example.at',
    make: 'Seat',
    model: 'Leon ST',
    year: 2021,
    salePrice: 17_500,
    purchasePrice: 13_800,
    endsInDays: 80,
    shortened: false,
    site: 'main',
    cancelled: false,
  },
  {
    saleNumber: 'DEMO-GW-YDAY',
    vin: 'WARRANTYDEMO00006',
    email: 'demo.gewaehrleistung.yday@example.at',
    make: 'Opel',
    model: 'Astra Sports Tourer',
    year: 2020,
    salePrice: 14_200,
    purchasePrice: 11_000,
    endsInDays: -1,
    shortened: false,
    site: 'main',
    cancelled: false,
  },
  {
    saleNumber: 'DEMO-GW-GRZ',
    vin: 'WARRANTYDEMO00007',
    email: 'demo.gewaehrleistung.grz@example.at',
    make: 'Ford',
    model: 'Focus Turnier',
    year: 2021,
    salePrice: 16_400,
    purchasePrice: 12_900,
    endsInDays: 20,
    shortened: false,
    site: 'grz',
    cancelled: false,
  },
  {
    saleNumber: 'DEMO-GW-CANC',
    vin: 'WARRANTYDEMO00008',
    email: 'demo.gewaehrleistung.canc@example.at',
    make: 'Hyundai',
    model: 'i30 Kombi',
    year: 2021,
    salePrice: 15_800,
    purchasePrice: 12_300,
    endsInDays: 15,
    shortened: false,
    site: 'main',
    cancelled: true,
  },
];

export const DEMO_GEWAHRLEISTUNG_SALE_NUMBERS = DEMO_GEWAHRLEISTUNG_CASES.map(
  (c) => c.saleNumber,
);
export const DEMO_GEWAHRLEISTUNG_VINS = DEMO_GEWAHRLEISTUNG_CASES.map(
  (c) => c.vin,
);
export const DEMO_GEWAHRLEISTUNG_PURCHASE_NUMBERS =
  DEMO_GEWAHRLEISTUNG_CASES.map((c) => `AUT408-GW-${c.saleNumber}`);
export const DEMO_GEWAHRLEISTUNG_CUSTOMER_EMAILS =
  DEMO_GEWAHRLEISTUNG_CASES.map((c) => c.email);

/** Calendar day (`YYYY-MM-DD`) `years` before `isoDay`; 29 Feb falls back to 28 Feb. */
function subtractYears(isoDay: string, years: number): string {
  const [y, m, d] = isoDay.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y - years, m, 0)).getUTCDate();
  return new Date(Date.UTC(y - years, m - 1, Math.min(d, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/**
 * Fact dates of a demo case relative to `today` (Vienna `YYYY-MM-DD`). Handover lies one (shortened) or two years
 * before the target Basisfrist end; first registration three years before handover, so the shortening rule holds.
 * The B2B sale has no Frist and is handed over 60 days ago.
 */
export function demoGewaehrleistungDates(
  today: string,
  demoCase: Pick<DemoGewaehrleistungCase, 'endsInDays' | 'shortened'>,
) {
  const handedOver =
    demoCase.endsInDays === null
      ? addIsoDays(today, -60)
      : subtractYears(
          addIsoDays(today, demoCase.endsInDays),
          demoCase.shortened ? 1 : 2,
        );
  return {
    contractConcludedAt: new Date(
      `${addIsoDays(handedOver, -5)}T00:00:00.000Z`,
    ),
    handedOverAt: new Date(`${handedOver}T00:00:00.000Z`),
    firstRegistrationDate: new Date(
      `${subtractYears(handedOver, 3)}T00:00:00.000Z`,
    ),
  };
}
