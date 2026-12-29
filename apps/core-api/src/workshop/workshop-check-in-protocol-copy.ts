import type { DisplayLanguage } from '@prisma/client';

export type WorkshopCheckInProtocolCopy = {
  title: string;
  orderLabel: string;
  dateLabel: string;
  customerTitle: string;
  vehicleTitle: string;
  plateLabel: string;
  vinLabel: string;
  requestTitle: string;
  commitmentsTitle: string;
  pickupLabel: string;
  callbackLabel: string;
  approvalLimitLabel: string;
  loanerLabel: string;
  noLoaner: string;
  addendaTitle: string;
  addendumLabel: string;
  addendumUnsigned: string;
  emailSubject: (orderNumber: string) => string;
  emailBody: (orderNumber: string, sender: string) => string;
};

const COPY: Record<DisplayLanguage, WorkshopCheckInProtocolCopy> = {
  de: {
    title: 'Annahmeprotokoll',
    orderLabel: 'Auftrag',
    dateLabel: 'Datum',
    customerTitle: 'Kunde',
    vehicleTitle: 'Fahrzeug',
    plateLabel: 'Kennzeichen',
    vinLabel: 'FIN',
    requestTitle: 'Ihr Anliegen',
    commitmentsTitle: 'Vereinbarungen',
    pickupLabel: 'Zugesagte Abholung',
    callbackLabel: 'Rückrufnummer',
    approvalLimitLabel: 'Freigabegrenze',
    loanerLabel: 'Ersatzwagen',
    noLoaner: 'Keiner',
    addendaTitle: 'Nachträge',
    addendumLabel: 'Nachtrag',
    addendumUnsigned: 'Ohne Unterschrift des Kunden ergänzt',
    emailSubject: (orderNumber) =>
      `Annahmeprotokoll zum Auftrag ${orderNumber}`,
    emailBody: (orderNumber, sender) =>
      `Guten Tag,\n\nim Anhang finden Sie das Annahmeprotokoll zum Auftrag ${orderNumber}.\n\nFreundliche Grüße\n${sender}`,
  },
  en: {
    title: 'Check-in record',
    orderLabel: 'Order',
    dateLabel: 'Date',
    customerTitle: 'Customer',
    vehicleTitle: 'Vehicle',
    plateLabel: 'Plate',
    vinLabel: 'VIN',
    requestTitle: 'Your request',
    commitmentsTitle: 'Agreements',
    pickupLabel: 'Promised pickup',
    callbackLabel: 'Callback number',
    approvalLimitLabel: 'Approval limit',
    loanerLabel: 'Loaner car',
    noLoaner: 'None',
    addendaTitle: 'Addenda',
    addendumLabel: 'Addendum',
    addendumUnsigned: 'Added without the customer’s signature',
    emailSubject: (orderNumber) => `Check-in record for order ${orderNumber}`,
    emailBody: (orderNumber, sender) =>
      `Hello,\n\nattached you find the check-in record for order ${orderNumber}.\n\nKind regards\n${sender}`,
  },
};

export function getWorkshopCheckInProtocolCopy(
  documentLocale: DisplayLanguage,
): WorkshopCheckInProtocolCopy {
  return COPY[documentLocale];
}
