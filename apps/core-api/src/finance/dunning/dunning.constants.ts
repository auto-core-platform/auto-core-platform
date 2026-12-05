/** AUT-1079 / AUT-1073 Vorgaben 1-4: dunning settings limits and legally fixed values. */

/** Level 0 is the fee-free payment reminder; levels 1..5 are reminders (default 3 reminders). */
export const MAX_DUNNING_LEVEL = 5;
export const DEFAULT_REMINDER_COUNT = 3;

/** B2B flat fee under § 458 UGB: one fixed amount, applied once per invoice, never per level. */
export const B2B_FLAT_FEE_AMOUNT = 40;

export type DefaultDunningLevel = {
  level: number;
  days_after_due: number;
  payment_deadline_days: number;
  text_de: string;
  text_en: string;
};

export const DEFAULT_DUNNING_LEVELS: readonly DefaultDunningLevel[] = [
  {
    level: 0,
    days_after_due: 7,
    payment_deadline_days: 7,
    text_de: 'Zahlungserinnerung: Die Rechnung ist noch offen.',
    text_en: 'Payment reminder: the invoice is still open.',
  },
  {
    level: 1,
    days_after_due: 21,
    payment_deadline_days: 7,
    text_de: '1. Mahnung: Bitte begleichen Sie die offene Rechnung.',
    text_en: '1st reminder: please settle the open invoice.',
  },
  {
    level: 2,
    days_after_due: 35,
    payment_deadline_days: 7,
    text_de: '2. Mahnung: Bitte begleichen Sie die offene Rechnung.',
    text_en: '2nd reminder: please settle the open invoice.',
  },
  {
    level: 3,
    days_after_due: 49,
    payment_deadline_days: 7,
    text_de: '3. Mahnung: Bitte begleichen Sie die offene Rechnung.',
    text_en: '3rd reminder: please settle the open invoice.',
  },
];
