import vehiclesDe from '../../../../locales/de/vehicles.json' with { type: 'json' }

/** German vehicles copy for Playwright locators (default UI locale). */
export const DE_VEHICLES = {
  scan: { upload: vehiclesDe.scan.upload },
  list: {
    title: vehiclesDe.list.title,
    addVehicle: vehiclesDe.list.addVehicle,
    rowAria: vehiclesDe.list.rowAria,
  },
  dialog: {
    addTitle: vehiclesDe.dialog.addTitle,
    editTitle: vehiclesDe.dialog.editTitle,
    make: vehiclesDe.dialog.make,
    model: vehiclesDe.dialog.model,
    year: vehiclesDe.dialog.year,
    plate: vehiclesDe.dialog.plate,
    makeRequired: vehiclesDe.dialog.makeRequired,
    modelRequired: vehiclesDe.dialog.modelRequired,
    yearRequired: vehiclesDe.dialog.yearRequired,
    moreDetails: vehiclesDe.dialog.moreDetails,
    co2OutOfRange: vehiclesDe.dialog.co2OutOfRange,
    vin: vehiclesDe.dialog.vin,
    vinLength: vehiclesDe.dialog.vinLength,
    vinCharset: vehiclesDe.dialog.vinCharset,
    create: vehiclesDe.dialog.create,
    saveFailed: vehiclesDe.dialog.saveFailed,
    created: vehiclesDe.dialog.created,
    saveChanges: vehiclesDe.dialog.saveChanges,
  },
  detail: {
    vehicleInfo: vehiclesDe.detail.vehicleInfo,
    editVehicle: vehiclesDe.detail.editVehicle,
    serviceOrder: vehiclesDe.detail.serviceOrder,
  },
  dashboardWidgets: {
    pickerlDueTitle: vehiclesDe.dashboardWidgets.pickerlDueTitle,
  },
  pickerlDue: {
    title: vehiclesDe.pickerlDue.title,
    unknownHint: vehiclesDe.pickerlDue.unknownHint_other.replace('{{count}} ', ''),
    exportCsv: vehiclesDe.pickerlDue.exportCsv,
    searchPlaceholder: vehiclesDe.pickerlDue.searchPlaceholder,
    createOrder: vehiclesDe.pickerlDue.createOrder,
    statusAria: vehiclesDe.pickerlDue.statusAria,
    statusInGrace: vehiclesDe.pickerlDue.statusInGrace,
    statusDueSoon: vehiclesDe.pickerlDue.statusDueSoon,
    statusOverdue: vehiclesDe.pickerlDue.statusOverdue,
    graceEnd: vehiclesDe.pickerlDue.columns.graceEnd,
    noConsentBadge: vehiclesDe.pickerlDue.noConsentBadge,
    noPhoneConsentHint: vehiclesDe.pickerlDue.noPhoneConsentHint,
    obtainConsentHint: vehiclesDe.pickerlDue.obtainConsentHint,
    phoneConsentAria: vehiclesDe.pickerlDue.phoneConsentAria,
    phoneConsentYes: vehiclesDe.pickerlDue.phoneConsentYes,
    phoneConsentNo: vehiclesDe.pickerlDue.phoneConsentNo,
  },
  gewaehrleistungDue: {
    title: vehiclesDe.gewaehrleistungDue.title,
  },
  recordPickerlDialog: {
    firstRegistrationLink: vehiclesDe.recordPickerlDialog.firstRegistrationLink,
  },
  pickerlSection: {
    warningsInfoAria: vehiclesDe.pickerlSection.warningsInfoAria,
    missingFirstRegistration: vehiclesDe.pickerlSection.missingFirstRegistration,
    noInspectionRecorded: vehiclesDe.pickerlSection.noInspectionRecorded,
    dueLabel: vehiclesDe.pickerlSection.dueLabel,
    columns: vehiclesDe.pickerlSection.columns,
    createOrder: vehiclesDe.pickerlSection.createOrder,
    openOrder: vehiclesDe.pickerlSection.openOrder,
    checkingOrder: vehiclesDe.pickerlSection.checkingOrder,
    orderCheckRetry: vehiclesDe.pickerlSection.orderCheckRetry,
  },
  gewaehrleistungSection: {
    repairsNoteAria: vehiclesDe.gewaehrleistungSection.repairsNoteAria,
  },
} as const

/** `list.rowAria` with `{{vehicle}}` filled in (e.g. "Fahrzeug Honda Civic"). */
export function deVehicleListRowAria(vehicleLabel: string): string {
  return vehiclesDe.list.rowAria.replace('{{vehicle}}', vehicleLabel)
}
