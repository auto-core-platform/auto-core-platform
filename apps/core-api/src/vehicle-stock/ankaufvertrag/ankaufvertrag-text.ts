/**
 * Wording of the purchase contract (AUT-4509), own text for Austria and Germany. Change the wording only together
 * with `ANKAUFVERTRAG_TEXT_VERSION`: every printed contract records the version it was printed with.
 */
export const ANKAUFVERTRAG_TEXT_VERSION = '2026-12-v1';

/** Set to true once a lawyer has confirmed this text version. The settings page warns the owner until then. */
export const ANKAUFVERTRAG_LAWYER_CONFIRMED: boolean = false;

export type AnkaufvertragCountry = 'AT' | 'DE';

export type AnkaufvertragText = {
  title: string;
  vinLabel: string;
  plateLabel: string;
  firstRegistrationLabel: string;
  papersLabel: string;
  ownershipPrivate: string;
  ownershipBusiness: string;
  noLoan: string;
  loan: (bank: string, amount: string) => string;
  accidentsLabel: string;
  defectsLabel: string;
  noneKnown: string;
  completeness: string;
};

export const ANKAUFVERTRAG_TEXTS: Record<
  AnkaufvertragCountry,
  AnkaufvertragText
> = {
  AT: {
    title: 'Ankaufvertrag für ein gebrauchtes Kraftfahrzeug',
    vinLabel: 'Fahrgestellnummer (FIN)',
    plateLabel: 'Kennzeichen',
    firstRegistrationLabel: 'Erstzulassung',
    papersLabel: 'Übergebene Papiere (Zulassungsschein, Typenschein, Pickerl)',
    ownershipPrivate:
      'Der Verkäufer erklärt, Eigentümer des Fahrzeugs zu sein und darüber frei verfügen zu können. Außer einem unten angeführten Kredit bestehen keine Rechte Dritter.',
    ownershipBusiness:
      'Der Verkäufer verkauft als Unternehmer und erklärt, zum Verkauf berechtigt zu sein und dem Käufer das Eigentum verschaffen zu können. Außer einem unten angeführten Kredit bestehen keine Rechte Dritter.',
    noLoan: 'Auf dem Fahrzeug ist kein Kredit oder Leasing offen.',
    loan: (bank, amount) =>
      `Auf dem Fahrzeug ist ein Kredit offen: ${bank}, offener Betrag ${amount}. Der Käufer darf diesen Betrag aus dem Kaufpreis an den Kreditgeber zahlen.`,
    accidentsLabel: 'Bekannte Unfallschäden',
    defectsLabel: 'Bekannte Mängel',
    noneKnown: 'Keine bekannt',
    completeness:
      'Der Verkäufer bestätigt, dass seine Angaben vollständig und richtig sind.',
  },
  DE: {
    title: 'Ankaufvertrag über ein gebrauchtes Kraftfahrzeug',
    vinLabel: 'Fahrzeug-Identifizierungsnummer (FIN)',
    plateLabel: 'Amtliches Kennzeichen',
    firstRegistrationLabel: 'Datum der Erstzulassung',
    papersLabel: 'Übergebene Unterlagen (Zulassungsbescheinigung I und II, HU)',
    ownershipPrivate:
      'Der Verkäufer versichert, alleiniger Eigentümer des Fahrzeugs zu sein und frei darüber verfügen zu dürfen. Abgesehen von einer unten genannten Finanzierung ist das Fahrzeug frei von Rechten Dritter.',
    ownershipBusiness:
      'Der Verkäufer handelt als Unternehmer und versichert, zur Veräußerung berechtigt zu sein und dem Käufer das Eigentum verschaffen zu können. Abgesehen von einer unten genannten Finanzierung ist das Fahrzeug frei von Rechten Dritter.',
    noLoan: 'Für das Fahrzeug besteht keine offene Finanzierung.',
    loan: (bank, amount) =>
      `Für das Fahrzeug besteht eine offene Finanzierung: ${bank}, Restschuld ${amount}. Der Käufer ist berechtigt, die Restschuld aus dem Kaufpreis an den Kreditgeber abzulösen.`,
    accidentsLabel: 'Bekannte Unfallschäden',
    defectsLabel: 'Bekannte Sachmängel',
    noneKnown: 'Keine bekannt',
    completeness:
      'Der Verkäufer versichert die Richtigkeit und Vollständigkeit seiner Angaben.',
  },
};
