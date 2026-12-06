export type HolidayCountry = 'AT' | 'DE'

/** ISO 3166-2 subdivision codes as used by the holiday import (OpenHolidays). */
export const HOLIDAY_SUBDIVISIONS: Record<HolidayCountry, readonly { code: string; label: string }[]> = {
  AT: [
    { code: 'AT-1', label: 'Burgenland' },
    { code: 'AT-2', label: 'Kärnten' },
    { code: 'AT-3', label: 'Niederösterreich' },
    { code: 'AT-4', label: 'Oberösterreich' },
    { code: 'AT-5', label: 'Salzburg' },
    { code: 'AT-6', label: 'Steiermark' },
    { code: 'AT-7', label: 'Tirol' },
    { code: 'AT-8', label: 'Vorarlberg' },
    { code: 'AT-9', label: 'Wien' },
  ],
  DE: [
    { code: 'DE-BW', label: 'Baden-Württemberg' },
    { code: 'DE-BY', label: 'Bayern' },
    { code: 'DE-BE', label: 'Berlin' },
    { code: 'DE-BB', label: 'Brandenburg' },
    { code: 'DE-HB', label: 'Bremen' },
    { code: 'DE-HH', label: 'Hamburg' },
    { code: 'DE-HE', label: 'Hessen' },
    { code: 'DE-MV', label: 'Mecklenburg-Vorpommern' },
    { code: 'DE-NI', label: 'Niedersachsen' },
    { code: 'DE-NW', label: 'Nordrhein-Westfalen' },
    { code: 'DE-RP', label: 'Rheinland-Pfalz' },
    { code: 'DE-SL', label: 'Saarland' },
    { code: 'DE-SN', label: 'Sachsen' },
    { code: 'DE-ST', label: 'Sachsen-Anhalt' },
    { code: 'DE-SH', label: 'Schleswig-Holstein' },
    { code: 'DE-TH', label: 'Thüringen' },
  ],
}
