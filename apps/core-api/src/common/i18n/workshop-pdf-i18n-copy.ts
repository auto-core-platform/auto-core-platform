import type { DisplayLanguage } from './display-language.js';
import { createPdfTranslator } from './pdf-i18n.js';
import type { WorkshopPdfCopy } from '../../workshop/workshop-pdf-copy.js';

export function buildWorkshopPdfCopyFromI18n(
  documentLocale: DisplayLanguage,
): WorkshopPdfCopy {
  const t = createPdfTranslator(documentLocale);
  return {
    jobCardTitle: t('workshop.jobCardTitle'),
    pickupLabel: t('workshop.pickupLabel'),
    appointmentLabel: t('workshop.appointmentLabel'),
    priorityLabel: t('workshop.priorityLabel'),
    priorityLabels: {
      NORMAL: t('workshop.priorityNormal'),
      HIGH: t('workshop.priorityHigh'),
      URGENT: t('workshop.priorityUrgent'),
    },
    mechanicLabel: t('workshop.mechanicLabel'),
    serviceAdvisorLabel: t('workshop.serviceAdvisorLabel'),
    bayLabel: t('workshop.bayLabel'),
    internalDocumentBadge: t('workshop.internalDocumentBadge'),
    orderLabel: t('workshop.orderLabel'),
    customerSectionTitle: t('workshop.customerSectionTitle'),
    phoneLabel: t('workshop.phoneLabel'),
    emailLabel: t('workshop.emailLabel'),
    vehicleSectionTitle: t('workshop.vehicleSectionTitle'),
    vinLabel: t('workshop.vinLabel'),
    plateLabel: t('workshop.plateLabel'),
    odometerLabel: t('workshop.odometerLabel'),
    fuelLevelLabel: t('workshop.fuelLevelLabel'),
    reportedIssueTitle: t('workshop.reportedIssueTitle'),
    tasksSectionTitle: t('workshop.tasksSectionTitle'),
    noTasksMessage: t('workshop.noTasksMessage'),
    lineItemTypeHeader: t('workshop.lineItemTypeHeader'),
    lineItemNoHeader: t('workshop.lineItemNoHeader'),
    lineItemDescriptionHeader: t('workshop.lineItemDescriptionHeader'),
    lineItemQtyHeader: t('workshop.lineItemQtyHeader'),
    lineItemTypeLabels: {
      LABOR: t('workshop.lineItemTypeLabor'),
      PART: t('workshop.lineItemTypePart'),
      FEE: t('workshop.lineItemTypeFee'),
    },
    mechanicNotesLabel: t('workshop.mechanicNotesLabel'),
    workshopNoteTitle: t('workshop.workshopNoteTitle'),
    keyTagLabel: t('workshop.keyTagLabel'),
    footerSignatureLine: t('workshop.footerSignatureLine'),
    footerDocumentLabel: (orderNumber) =>
      t('workshop.footerDocumentLabel', { orderNumber }),
  };
}
