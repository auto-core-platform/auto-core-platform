import type { DisplayLanguage } from '@prisma/client';
import { buildWorkshopPdfCopyFromI18n } from '../common/i18n/workshop-pdf-i18n-copy.js';

export type WorkshopPdfCopy = {
  jobCardTitle: string;
  pickupLabel: string;
  appointmentLabel: string;
  priorityLabel: string;
  priorityLabels: Record<'NORMAL' | 'HIGH' | 'URGENT', string>;
  mechanicLabel: string;
  serviceAdvisorLabel: string;
  bayLabel: string;
  internalDocumentBadge: string;
  orderLabel: string;
  customerSectionTitle: string;
  phoneLabel: string;
  emailLabel: string;
  vehicleSectionTitle: string;
  vinLabel: string;
  plateLabel: string;
  odometerLabel: string;
  fuelLevelLabel: string;
  reportedIssueTitle: string;
  tasksSectionTitle: string;
  noTasksMessage: string;
  lineItemTypeHeader: string;
  lineItemNoHeader: string;
  lineItemDescriptionHeader: string;
  lineItemQtyHeader: string;
  /** Display names of the line item types (`LABOR`, `PART`, `FEE`); unknown types are shown as stored. */
  lineItemTypeLabels: Record<string, string>;
  mechanicNotesLabel: string;
  workshopNoteTitle: string;
  keyTagLabel: string;
  footerSignatureLine: string;
  footerDocumentLabel: (orderNumber: string) => string;
};

const WORKSHOP_PDF_COPY: Record<DisplayLanguage, WorkshopPdfCopy> = {
  de: {
    jobCardTitle: 'Werkstattkarte',
    pickupLabel: 'Fertig bis',
    appointmentLabel: 'Termin',
    priorityLabel: 'Priorität',
    priorityLabels: { NORMAL: 'Normal', HIGH: 'Hoch', URGENT: 'DRINGEND' },
    mechanicLabel: 'Mechaniker',
    serviceAdvisorLabel: 'Serviceberater',
    bayLabel: 'Arbeitsplatz',
    internalDocumentBadge: 'Internes Dokument',
    orderLabel: 'Auftrag',
    customerSectionTitle: 'Kunde',
    phoneLabel: 'Telefon',
    emailLabel: 'E-Mail',
    vehicleSectionTitle: 'Fahrzeug',
    vinLabel: 'FIN',
    plateLabel: 'Kennzeichen',
    odometerLabel: 'Kilometerstand',
    fuelLevelLabel: 'Tankfüllung',
    reportedIssueTitle: 'Gemeldetes Problem / Kundenbeanstandung',
    tasksSectionTitle: 'Aufgaben & Arbeiten',
    noTasksMessage: 'Noch keine Aufgaben zugewiesen.',
    lineItemTypeHeader: 'Typ',
    lineItemNoHeader: 'Art.-Nr.',
    lineItemDescriptionHeader: 'Beschreibung',
    lineItemQtyHeader: 'Menge',
    lineItemTypeLabels: { LABOR: 'Arbeit', PART: 'Teil', FEE: 'Gebühr' },
    mechanicNotesLabel: 'Mechanikernotizen',
    workshopNoteTitle: 'Hinweis an die Werkstatt',
    keyTagLabel: 'Schlüsselanhänger',
    footerSignatureLine:
      'Unterschrift Mechaniker: ___________________________ &nbsp;&nbsp;&nbsp;&nbsp; Datum: ________________',
    footerDocumentLabel: (orderNumber) => `Werkstattkarte ${orderNumber}`,
  },
  en: {
    jobCardTitle: 'Job card',
    pickupLabel: 'Ready by',
    appointmentLabel: 'Appointment',
    priorityLabel: 'Priority',
    priorityLabels: { NORMAL: 'Normal', HIGH: 'High', URGENT: 'URGENT' },
    mechanicLabel: 'Mechanic',
    serviceAdvisorLabel: 'Service advisor',
    bayLabel: 'Bay',
    internalDocumentBadge: 'Internal Document',
    orderLabel: 'Order',
    customerSectionTitle: 'Customer',
    phoneLabel: 'Phone',
    emailLabel: 'Email',
    vehicleSectionTitle: 'Vehicle Details',
    vinLabel: 'VIN',
    plateLabel: 'Plate',
    odometerLabel: 'Odometer',
    fuelLevelLabel: 'Fuel Level',
    reportedIssueTitle: 'Reported Issue / Customer Complaint',
    tasksSectionTitle: 'Tasks & Operations',
    noTasksMessage: 'No tasks assigned yet.',
    lineItemTypeHeader: 'Type',
    lineItemNoHeader: 'Item No',
    lineItemDescriptionHeader: 'Description',
    lineItemQtyHeader: 'Qty',
    lineItemTypeLabels: { LABOR: 'Labor', PART: 'Part', FEE: 'Fee' },
    mechanicNotesLabel: 'Mechanic Notes',
    workshopNoteTitle: 'Note to the workshop',
    keyTagLabel: 'Key tag',
    footerSignatureLine:
      "Mechanic's signature: ___________________________ &nbsp;&nbsp;&nbsp;&nbsp; Date: ________________",
    footerDocumentLabel: (orderNumber) => `Job card ${orderNumber}`,
  },
};

export function getWorkshopPdfCopy(
  documentLocale: DisplayLanguage,
  mode: 'legacy' | 'localized' = 'legacy',
): WorkshopPdfCopy {
  if (mode === 'legacy') {
    return WORKSHOP_PDF_COPY.de;
  }
  return buildWorkshopPdfCopyFromI18n(documentLocale);
}
