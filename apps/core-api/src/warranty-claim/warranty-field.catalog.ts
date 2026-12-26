/**
 * AUT-4583: the claim fields a brand setting can switch on. Manufacturers differ, so a setting picks
 * fields from this list and gives each its required flag, length, codes and place in the portal.
 */
export type WarrantyFieldKind =
  /** ACP knows the value; it cannot be typed. */
  | 'auto'
  /** ACP fills it in; the advisor may correct it. */
  | 'prefilled'
  | 'text'
  | 'date'
  | 'int'
  | 'decimal'
  /** Picked from the lines of the claim. */
  | 'partLine'
  | 'labourLine'
  /** Met by a photo on the order. */
  | 'photo';

export interface WarrantyFieldDefinition {
  kind: WarrantyFieldKind;
  /** Column title of the transfer file and name in messages. */
  label: string;
}

export const WARRANTY_FIELDS = {
  vin: { kind: 'auto', label: 'FIN' },
  firstRegistration: { kind: 'auto', label: 'Erstzulassung' },
  orderNumber: { kind: 'auto', label: 'Auftragsnummer' },
  dealerNumber: { kind: 'auto', label: 'Händlernummer' },
  parts: { kind: 'auto', label: 'Teile' },
  labourHours: { kind: 'auto', label: 'Arbeitsstunden' },
  complaint: { kind: 'auto', label: 'Beanstandung' },
  causeCorrection: { kind: 'auto', label: 'Ursache und Behebung' },
  claimedAmount: { kind: 'auto', label: 'Beantragter Betrag netto' },
  mileage: { kind: 'prefilled', label: 'Kilometerstand' },
  technician: { kind: 'prefilled', label: 'Techniker' },
  advisor: { kind: 'prefilled', label: 'Serviceberater' },
  repairStart: { kind: 'prefilled', label: 'Reparaturbeginn' },
  repairEnd: { kind: 'prefilled', label: 'Reparaturende' },
  claimType: { kind: 'text', label: 'Antragsart' },
  faultCode: { kind: 'text', label: 'Fehlercode' },
  causeCode: { kind: 'text', label: 'Ursachencode' },
  conditionCode: { kind: 'text', label: 'Zustandscode' },
  damageCode: { kind: 'text', label: 'Schadenscode' },
  labourCode: { kind: 'text', label: 'Arbeitswert des Herstellers' },
  causingPart: { kind: 'partLine', label: 'Schadensverursachendes Teil' },
  mainLabour: { kind: 'labourLine', label: 'Hauptarbeitsposition' },
  failureDate: { kind: 'date', label: 'Ausfalldatum' },
  photo: { kind: 'photo', label: 'Foto' },
  approvalNumber: { kind: 'text', label: 'Freigabenummer' },
  approvalMethod: { kind: 'text', label: 'Freigabeart' },
  approvalComment: { kind: 'text', label: 'Freigabekommentar' },
  resubmissionComment: {
    kind: 'text',
    label: 'Kommentar zur Wiedereinreichung',
  },
  externalWorkAmount: { kind: 'decimal', label: 'Fremdleistung netto' },
  externalBillNumber: { kind: 'text', label: 'Fremdrechnungsnummer' },
  partFittedDate: { kind: 'date', label: 'Einbaudatum des Teils' },
  partFittedMileage: { kind: 'int', label: 'Kilometerstand beim Einbau' },
  originalInvoiceNumber: { kind: 'text', label: 'Ursprüngliche Rechnung' },
} as const satisfies Record<string, WarrantyFieldDefinition>;

export type WarrantyFieldKey = keyof typeof WARRANTY_FIELDS;

export const WARRANTY_FIELD_KEYS = Object.keys(
  WARRANTY_FIELDS,
) as WarrantyFieldKey[];

export function warrantyFieldKind(key: WarrantyFieldKey): WarrantyFieldKind {
  return WARRANTY_FIELDS[key].kind;
}

/** Whether the advisor can store a value for the field on the claim. */
export function isWarrantyFieldTyped(key: WarrantyFieldKey): boolean {
  return ['prefilled', 'text', 'date', 'int', 'decimal'].includes(
    warrantyFieldKind(key),
  );
}

export interface WarrantyFieldSetting {
  key: WarrantyFieldKey;
  required: boolean;
  maxLength?: number;
  /** Allowed values; empty means free text. */
  codes?: string[];
}

export interface WarrantyBrandConfig {
  dealerNumber?: string;
  /** AUT-4656: one warranty invoice per claim instead of one per payer. */
  invoicePerClaim?: boolean;
  /** The fields the claim has, in the order of the manufacturer's portal. */
  fields: WarrantyFieldSetting[];
  shares: { parts?: number; labour?: number; external?: number };
  maxAmounts: { parts?: number; labour?: number; external?: number };
  /** Column titles of the answer file and the words it uses for the decision. */
  answer?: {
    numberColumn: string;
    statusColumn: string;
    amountColumn?: string;
    reasonColumn?: string;
    approvedValues: string[];
    rejectedValues: string[];
  };
}
