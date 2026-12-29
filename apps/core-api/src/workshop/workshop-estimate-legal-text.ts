import { createHash } from 'node:crypto';

/**
 * Code-owned, versioned legal copy for the Kostenvoranschlag (ADR-0025 §1,
 * AUT-360 D5/D19). Tenants cannot edit or remove it. Every sent version stores
 * the version id, the hash and the paragraphs it used.
 *
 * DRAFT: no lawyer-approved wording exists in the repository yet (AUT-360 D19
 * is open). The paragraphs below are an engineering draft built only from the
 * requirements in the feature spec. Customer send stays behind
 * CUSTOMER_ESTIMATE_SEND_ENABLED until the lawyer approves; the next approved
 * wording must ship as a new version id.
 */
export const WORKSHOP_ESTIMATE_LEGAL_TEXT_VERSION = 'kv-legal-de-v2';

export const WORKSHOP_ESTIMATE_NON_BINDING_DECLARATION_DE =
  'Dieser Kostenvoranschlag ist unverbindlich. Er beruht auf der Einschätzung der Arbeiten und Teile zum Zeitpunkt der Erstellung. Sie müssen die Arbeiten nicht beauftragen; beauftragen Sie sie, ist der Auftrag zahlungspflichtig.';

export const WORKSHOP_ESTIMATE_FREE_OF_CHARGE_DE =
  'Die Erstellung dieses Kostenvoranschlags ist für Sie kostenlos.';

export const WORKSHOP_ESTIMATE_PRIVACY_NOTICE_DE =
  'Hinweise zur Verarbeitung Ihrer personenbezogenen Daten finden Sie in der Datenschutzerklärung unseres Betriebs.';

/**
 * English translation of `kv-legal-de-v2` (AUT-3884, AUT-3885). The German block stays authoritative; the last
 * paragraph says so, and that a translation error does not count against the consumer. It repeats
 * `legal.authoritativeGermanNotice` of the English PDF bundle, so there is one wording only.
 * DRAFT like the German text: the English wording still needs a lawyer's confirmation.
 */
export const WORKSHOP_ESTIMATE_LEGAL_TEXT_VERSION_EN = 'kv-legal-en-v2';

export const WORKSHOP_ESTIMATE_NON_BINDING_DECLARATION_EN =
  'This cost estimate is non-binding. It is based on the assessment of the work and parts at the time of preparation. You do not have to order the work; if you do, you must pay for the order.';

export const WORKSHOP_ESTIMATE_FREE_OF_CHARGE_EN =
  'This cost estimate is prepared free of charge.';

export const WORKSHOP_ESTIMATE_PRIVACY_NOTICE_EN =
  "Information on the processing of your personal data can be found in our workshop's privacy policy.";

export const WORKSHOP_ESTIMATE_TRANSLATION_NOTICE_EN =
  'The German version of the legal texts is authoritative. The English translation is provided for information. If this translation contains an error, that will not be to your disadvantage as a consumer. Mandatory statutory rights remain unaffected.';

export type WorkshopEstimateLegalBlock = {
  text_version: string;
  text_sha256: string;
  paragraphs: string[];
};

function legalBlock(
  version: string,
  paragraphs: string[],
): WorkshopEstimateLegalBlock {
  return {
    text_version: version,
    text_sha256: createHash('sha256')
      .update(JSON.stringify({ version, paragraphs }), 'utf8')
      .digest('hex'),
    paragraphs,
  };
}

/**
 * Legal block for one version. The free-of-charge sentence is included only
 * while the estimate is free (AUT-360: free by default). The validity sentence
 * is the date-specific paragraph, so it is built here and hashed with the rest.
 */
export function buildWorkshopEstimateLegalBlock(params: {
  freeOfCharge: boolean;
  validUntilLabel: string;
}): WorkshopEstimateLegalBlock {
  return legalBlock(WORKSHOP_ESTIMATE_LEGAL_TEXT_VERSION, [
    WORKSHOP_ESTIMATE_NON_BINDING_DECLARATION_DE,
    ...(params.freeOfCharge ? [WORKSHOP_ESTIMATE_FREE_OF_CHARGE_DE] : []),
    `Gültig bis ${params.validUntilLabel} Uhr.`,
    WORKSHOP_ESTIMATE_PRIVACY_NOTICE_DE,
  ]);
}

/** The English translation of the block above, frozen next to it at send (AUT-3884). */
export function buildWorkshopEstimateLegalBlockEn(params: {
  freeOfCharge: boolean;
  validUntilLabel: string;
}): WorkshopEstimateLegalBlock {
  return legalBlock(WORKSHOP_ESTIMATE_LEGAL_TEXT_VERSION_EN, [
    WORKSHOP_ESTIMATE_NON_BINDING_DECLARATION_EN,
    ...(params.freeOfCharge ? [WORKSHOP_ESTIMATE_FREE_OF_CHARGE_EN] : []),
    `Valid until ${params.validUntilLabel}.`,
    WORKSHOP_ESTIMATE_PRIVACY_NOTICE_EN,
    WORKSHOP_ESTIMATE_TRANSLATION_NOTICE_EN,
  ]);
}
