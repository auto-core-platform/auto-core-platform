import {
  ADMINS,
  ADMINS_ACCOUNTING,
  CASHIERS,
  BACK_OFFICE,
  BACK_OFFICE_DEMO,
  BACK_OFFICE_DEMO_ACCOUNTING,
  BACK_OFFICE_TECH,
  EVERY_ROLE,
  classified,
  op,
} from './operation-helpers.js';
import type { OperationTable } from './operation-types.js';

const BACK_OFFICE_TECH_ACCOUNTING = [
  ...BACK_OFFICE_TECH,
  'ACCOUNTING',
] as const;

export const ADMIN_OPERATIONS: OperationTable = {
  'SavedViewsController.list': classified(
    'session',
    'List personal and permitted tenant saved views.',
    EVERY_ROLE,
  ),
  'SavedViewsController.importStatus': classified(
    'session',
    'Check whether the current user has already imported local saved views for this tenant.',
    EVERY_ROLE,
  ),
  'SavedViewsController.importViews': classified(
    'session',
    'Import local saved views once per (tenant, user) (service validates hrefs and limits).',
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'SavedViewsController.create': classified(
    'session',
    'Create a personal or shared saved view (service checks list read permission and views.shared.manage).',
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'SavedViewsController.update': classified(
    'session',
    'Update a personal or shared saved view (service checks ownership and views.shared.manage).',
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'SavedViewsController.remove': classified(
    'session',
    'Delete a personal or shared saved view (service checks ownership and views.shared.manage).',
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'SavedViewsController.copy': classified(
    'session',
    'Copy a permitted saved view into own personal views.',
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'DashboardWidgetsController.list': classified(
    'session',
    "List the caller's own dashboard widgets in the active tenant.",
    EVERY_ROLE,
  ),
  'DashboardWidgetsController.hiddenCards': classified(
    'session',
    'List the fixed dashboard cards the caller has hidden in the active tenant.',
    EVERY_ROLE,
  ),
  'DashboardWidgetsController.setCardHidden': classified(
    'session',
    'Hide or show one fixed dashboard card for the caller (tenant and user scoped).',
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'DashboardWidgetsController.importWidgets': classified(
    'session',
    'Import local dashboard widgets (additive, duplicates skipped, limit 30).',
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'DashboardWidgetsController.offerDefaults': classified(
    'session',
    'Offer the role-template widgets once per user and tenant, in template order (tenant and user scoped).',
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'DashboardWidgetsController.replace': classified(
    'session',
    "Replace the caller's own dashboard widgets (reset to role templates and undo; tenant and user scoped).",
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'DashboardWidgetsController.create': classified(
    'session',
    "Create one of the caller's own dashboard widgets (tenant and user scoped).",
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'DashboardWidgetsController.update': classified(
    'session',
    "Edit the display of one of the caller's own dashboard widgets (tenant and user scoped).",
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'DashboardWidgetsController.swap': classified(
    'session',
    "Swap the positions of two of the caller's own dashboard widgets (tenant and user scoped).",
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'DashboardWidgetsController.remove': classified(
    'session',
    "Delete one of the caller's own dashboard widgets (tenant and user scoped).",
    BACK_OFFICE_TECH_ACCOUNTING,
  ),
  'CustomFieldsController.listDefinitions': op(
    'custom_field.definition.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'CustomFieldsController.exportCatalogue': op(
    'custom_field.definition.manage',
    ADMINS,
    'tenant',
  ),
  'CustomFieldsController.getUsage': op(
    'custom_field.definition.manage',
    ADMINS,
    'tenant',
  ),
  'CustomFieldsController.createDefinition': op(
    'custom_field.definition.manage',
    ADMINS,
    'tenant',
  ),
  'CustomFieldsController.updateDefinition': op(
    'custom_field.definition.manage',
    ADMINS,
    'tenant',
  ),
  'CustomFieldsController.reorderDefinitions': op(
    'custom_field.definition.manage',
    ADMINS,
    'tenant',
  ),
  'SiteController.listSites': op(
    'site.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'SiteController.getSite': op(
    'site.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'SiteController.createSite': op('site.create', ADMINS, 'tenant'),
  'SiteController.updateSite': op('site.update', ADMINS, 'tenant'),
  'SiteController.deleteSite': op('site.delete', ADMINS, 'tenant', [
    'business_state',
  ]),
  'SiteController.listSiteMemberships': op(
    'site.membership.read',
    ADMINS,
    'tenant',
  ),
  'SiteController.addSiteMembership': op(
    'site.membership.manage',
    ADMINS,
    'tenant',
  ),
  'SiteController.removeSiteMembership': op(
    'site.membership.manage',
    ADMINS,
    'tenant',
  ),
  'CashRegisterController.listCashRegisters': op(
    'cash_register.read',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashRegisterController.createCashRegister': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'CashRegisterAccessController.updateLimits': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'CashRegisterAccessController.listUsers': op(
    'cash_register.read',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashRegisterAccessController.setUsers': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'CashRegisterActionsController.takePayment': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'CashRegisterActionsController.reprintReceipt': op(
    'cash_register.receipt.reprint',
    CASHIERS,
    'site',
  ),
  'CashRegisterActionsController.recordExpense': op(
    'cash_register.expense.record',
    CASHIERS,
    'site',
  ),
  'CashRegisterActionsController.recordTransfer': op(
    'cash_register.transfer.record',
    CASHIERS,
    'site',
  ),
  'CashRegisterActionsController.payOutCredit': op(
    'cash_register.credit.pay_out',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashRegisterActionsController.correctPayment': op(
    'cash_register.payment.correct',
    CASHIERS,
    'site',
  ),
  'CashRegisterActionsController.closeDay': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashRegisterActionsController.recordPrivateMovement': op(
    'cash_register.private.record',
    ADMINS,
    'site',
  ),
  'CashRegisterActionsController.listApprovals': op(
    'cash_register.approval.confirm',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashRegisterActionsController.confirmApproval': op(
    'cash_register.approval.confirm',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashClosingController.report': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashClosingController.reportPdf': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashClosingController.startCount': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashClosingController.cancelCount': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashClosingController.close': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashClosingController.list': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashClosingController.closingPdf': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashClosingController.explainTerminal': op(
    'cash_register.closing.create',
    CASHIERS,
    'site',
  ),
  'CashClosingController.correctMethod': op(
    'cash_register.payment.correct',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.options': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.list': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.one': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.open': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.zeroReceipt': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.pay': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.cancel': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.correct': op(
    'cash_register.payment.correct',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.print': op(
    'cash_register.receipt.reprint',
    CASHIERS,
    'site',
  ),
  'RegisterPaymentController.offer': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'CashMovementController.overview': op(
    'cash_register.transfer.record',
    CASHIERS,
    'site',
  ),
  'CashMovementController.transfer': op(
    'cash_register.transfer.record',
    CASHIERS,
    'site',
  ),
  'CashMovementController.expense': op(
    'cash_register.expense.record',
    CASHIERS,
    'site',
  ),
  'CashMovementController.otherIncome': op(
    'cash_register.expense.record',
    CASHIERS,
    'site',
  ),
  'CashMovementController.privateMovement': op(
    'cash_register.private.record',
    ADMINS,
    'site',
  ),
  'CashMovementController.oldPayment': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'CashMovementController.oldPayout': op(
    'cash_register.credit.pay_out',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashMovementController.checkOldDocument': op(
    'cash_register.payment.take',
    CASHIERS,
    'site',
  ),
  'CashMovementController.safeToBank': op(
    'cash_register.safe.manage',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashMovementController.countSafe': op(
    'cash_register.safe.manage',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashMovementController.voucher': op(
    'cash_register.transfer.record',
    CASHIERS,
    'site',
  ),
  'CashRegisterController.saveFinanzOnlineUser': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'CashRegisterController.getTseTaxReport': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'CashRegisterController.setUpCashRegister': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'CashRegisterController.decommissionCashRegister': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'CashRegisterController.reportRegisterOutage': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'GermanExportController.list': op(
    'cash_register.read',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'GermanExportController.create': op(
    'cash_register.read',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'GermanExportController.download': op(
    'cash_register.read',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'GermanExportController.resend': op('cash_register.manage', ADMINS, 'site'),
  'CashRegisterController.downloadRegisterExport': op(
    'cash_register.read',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashRegisterController.listRegisterReceipts': op(
    'cash_register.read',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CashRegisterController.markRegisterReceiptPrinted': op(
    'cash_register.manage',
    ADMINS,
    'site',
  ),
  'StandardFeeController.list': op(
    'legal_entity.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'StandardFeeController.create': op('legal_entity.update', ADMINS, 'tenant'),
  'StandardFeeController.update': op('legal_entity.update', ADMINS, 'tenant'),
  'TenantSetupController.getStatus': op(
    'workshop.settings.update',
    ADMINS,
    'tenant',
  ),
  'LegalEntityController.listLegalEntities': op(
    'legal_entity.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegalEntityController.getAccountingProfile': op(
    'legal_entity.accounting_profile.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegalEntityController.updateAccountingProfile': op(
    'legal_entity.accounting_profile.update',
    ADMINS,
    'tenant',
    ['fiscal_lock'],
  ),
  'LegalEntityController.getLegalEntity': op(
    'legal_entity.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegalEntityController.listBankAccounts': op(
    'legal_entity.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegalEntityController.addBankAccount': op(
    'legal_entity.update',
    ADMINS,
    'tenant',
  ),
  'LegalEntityController.removeBankAccount': op(
    'legal_entity.update',
    ADMINS,
    'tenant',
  ),
  'LegalEntityController.createLegalEntity': op(
    'legal_entity.create',
    ADMINS,
    'tenant',
  ),
  'LegalEntityController.updateLegalEntity': op(
    'legal_entity.update',
    ADMINS,
    'tenant',
  ),
  'LegalEntityController.deleteLegalEntity': op(
    'legal_entity.delete',
    ADMINS,
    'tenant',
    ['business_state'],
  ),
  'EInvoiceController.getSeller': op(
    'legal_entity.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'EInvoiceController.updateSeller': op(
    'legal_entity.update',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.getProfile': op(
    'document_branding.read',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.getFooterStatus': op(
    'document_branding.read',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.updateFooter': op(
    'document_branding.confirm',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.saveDraft': op(
    'document_branding.edit',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.setDraftSource': op(
    'document_branding.edit',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.removeDraftSource': op(
    'document_branding.edit',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.discardDraft': op(
    'document_branding.edit',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.confirm': op(
    'document_branding.confirm',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.reset': op(
    'document_branding.reset',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.preview': op(
    'document_branding.preview',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.uploadAsset': op(
    'document_branding.upload',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.createExtraction': op(
    'document_branding.extract',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.getExtraction': op(
    'document_branding.read',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.discardExtraction': op(
    'document_branding.edit',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.getAsset': op(
    'document_branding.read',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.getAssetContent': op(
    'document_branding.read',
    ADMINS,
    'tenant',
  ),
  'DocumentBrandingController.getAssetPagePreview': op(
    'document_branding.read',
    ADMINS,
    'tenant',
  ),
  'ImportController.createDryRun': op('import.create', ADMINS, 'tenant'),
  'ImportController.startDirectUpload': op(
    'import.upload.start',
    ADMINS,
    'tenant',
  ),
  'ImportController.finalizeDirectUpload': op(
    'import.upload.finalize',
    ADMINS,
    'tenant',
  ),
  'ImportController.listMappingProfiles': op(
    'import.mapping_profile.read',
    ADMINS,
    'tenant',
  ),
  'ImportController.createMappingProfile': op(
    'import.mapping_profile.create',
    ADMINS,
    'tenant',
  ),
  'ImportController.listSources': op('import.source.read', ADMINS, 'tenant'),
  'ImportController.createSource': op('import.source.create', ADMINS, 'tenant'),
  'ImportController.updateSource': op('import.source.update', ADMINS, 'tenant'),
  'ImportController.deleteSource': op(
    'import.source.delete',
    ADMINS,
    'tenant',
    ['business_state'],
  ),
  'ImportController.getTemplate': op(
    'import.template.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'ImportController.downloadTemplateCsv': op(
    'import.template.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'ImportController.listEntityTypes': op(
    'import.template.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'ImportController.listJobs': op('import.job.read', ADMINS, 'tenant'),
  'ImportController.listRows': op('import.job.read', ADMINS, 'tenant'),
  'ImportController.downloadErrors': op('import.job.read', ADMINS, 'tenant'),
  'ImportController.getJob': op('import.job.read', ADMINS, 'tenant'),
  'ImportController.previewUndo': op('import.undo.preview', ADMINS, 'tenant'),
  'ImportController.undoJob': op('import.undo', ADMINS, 'tenant', [
    'business_state',
  ]),
  'LegacyOpenItemRestoreController.previewRestore': op(
    'import.undo.preview',
    ADMINS,
    'tenant',
  ),
  'LegacyOpenItemRestoreController.restorePrevious': op(
    'import.undo',
    ADMINS,
    'tenant',
    ['business_state'],
  ),
  'ImportController.apply': op('import.apply', ADMINS, 'tenant', [
    'business_state',
  ]),
  'ImportController.cancel': op('import.cancel', ADMINS, 'tenant', [
    'business_state',
  ]),
  'CanonicalMigrationImportController.validateCanonicalMigration': op(
    'import.canonical_migration.validate',
    ADMINS,
    'tenant',
  ),
  'TenantApiKeyController.list': op('api_key.read', ADMINS, 'tenant'),
  'TenantApiKeyController.listRequests': op('api_key.read', ADMINS, 'tenant'),
  'TenantApiKeyController.create': op('api_key.create', ADMINS, 'tenant'),
  'TenantApiKeyController.renew': op('api_key.create', ADMINS, 'tenant'),
  'TenantApiKeyController.revoke': op('api_key.revoke', ADMINS, 'tenant'),
  'WebhookEndpointController.list': op('api_key.read', ADMINS, 'tenant'),
  'WebhookEventTypeController.list': op('api_key.read', ADMINS, 'tenant'),
  'WebhookEndpointController.create': op('api_key.create', ADMINS, 'tenant'),
  'WebhookEndpointController.rotate': op('api_key.create', ADMINS, 'tenant'),
  'WebhookEndpointController.testPing': op('api_key.create', ADMINS, 'tenant'),
  'WebhookEndpointController.enable': op('api_key.create', ADMINS, 'tenant'),
  'WebhookEndpointController.listDeliveries': op(
    'api_key.read',
    ADMINS,
    'tenant',
  ),
  'WebhookEndpointController.replay': op('api_key.create', ADMINS, 'tenant'),
  'WebhookEndpointController.revoke': op('api_key.revoke', ADMINS, 'tenant'),
  'ScannerIntegrationController.list': op('api_key.read', ADMINS, 'tenant'),
  'ScannerIntegrationController.options': op('api_key.read', ADMINS, 'tenant'),
  'ScannerIntegrationController.listDuplicateWrites': op(
    'api_key.read',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.listRequests': op(
    'api_key.read',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.create': op('api_key.create', ADMINS, 'tenant'),
  'ScannerIntegrationController.update': op('api_key.create', ADMINS, 'tenant'),
  'ScannerIntegrationController.rotate': op('api_key.create', ADMINS, 'tenant'),
  'ScannerIntegrationController.addInstallation': op(
    'api_key.create',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.removeInstallation': op(
    'api_key.create',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.addMapping': op(
    'api_key.create',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.removeMapping': op(
    'api_key.create',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.addUserLink': op(
    'api_key.create',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.removeUserLink': op(
    'api_key.create',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.setInstallationBlocked': op(
    'api_key.revoke',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.setUserLinkBlocked': op(
    'api_key.revoke',
    ADMINS,
    'tenant',
  ),
  'ScannerIntegrationController.revoke': op('api_key.revoke', ADMINS, 'tenant'),
  'TenantLocaleController.getCurrent': op(
    'tenant.locale.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'TenantLocaleController.patchCurrent': op(
    'tenant.locale.update',
    ADMINS,
    'tenant',
  ),
  'CatalogProviderSettingsController.getSettings': op(
    'settings.catalog_provider.read',
    ADMINS,
    'tenant',
  ),
  'CatalogProviderSettingsController.updateSettings': op(
    'settings.catalog_provider.update',
    ADMINS,
    'tenant',
  ),
  'CatalogProviderSettingsController.testConnection': op(
    'settings.catalog_provider.update',
    ADMINS,
    'tenant',
  ),
  'AutosignConnectionController.list': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'AutosignConnectionController.create': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'AutosignConnectionController.update': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'AutosignConnectionController.test': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  // The kind of the request decides which permission applies; both go to the same roles (ADR-0049 §8.1).
  'SignatureRequestController.refresh': {
    ...op(
      [
        'workshop.estimate.signature.request',
        'customer.privacy.signature.request',
      ],
      BACK_OFFICE,
      'tenant',
    ),
    selectedByInput: true,
  },
  'SignatureRequestController.remind': {
    ...op(
      [
        'workshop.estimate.signature.request',
        'customer.privacy.signature.request',
      ],
      BACK_OFFICE,
      'tenant',
    ),
    selectedByInput: true,
  },
  'SignatureRequestController.replace': {
    ...op(
      [
        'workshop.estimate.signature.request',
        'customer.privacy.signature.request',
      ],
      BACK_OFFICE,
      'tenant',
    ),
    selectedByInput: true,
  },
  'SignatureRequestController.signingLink': {
    ...op(
      [
        'workshop.estimate.signature.request',
        'customer.privacy.signature.request',
      ],
      BACK_OFFICE,
      'tenant',
    ),
    selectedByInput: true,
  },
  // Evidence metadata needs the read permission of the request's subject, like the signed PDF.
  'SignatureRequestController.detail': {
    ...op(
      ['workshop.estimate.read', 'customer.consent.read'],
      BACK_OFFICE,
      'tenant',
    ),
    selectedByInput: true,
  },
  'SignatureRequestController.withdraw': {
    ...op(
      [
        'workshop.estimate.signature.request',
        'customer.privacy.signature.request',
      ],
      BACK_OFFICE,
      'tenant',
    ),
    selectedByInput: true,
  },
  // Reading the stored signed PDF needs the read permission of the request's subject.
  'SignatureRequestController.signedDocument': {
    ...op(
      ['workshop.estimate.read', 'customer.consent.read'],
      BACK_OFFICE,
      'tenant',
    ),
    selectedByInput: true,
  },
  'AutosignConnectionController.clients': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'AutosignConnectionController.failedRequests': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  // Also needs customer.consent.record: the service checks it (the model keeps one legacy role set per permission).
  'PrivacyDeclarationTemplateController.list': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'AutosignConnectionController.retryFailedRequest': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'PrivacyDeclarationTemplateController.upload': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'PrivacyDeclarationTemplateController.update': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'PrivacyDeclarationTemplateController.validate': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'PrivacyDeclarationTemplateController.publish': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'PrivacyDeclarationTemplateController.retire': op(
    'settings.integrations.autosign.manage',
    ADMINS,
    'tenant',
  ),
  'AgentPolicyController.listRules': op('agent.policy.read', ADMINS, 'tenant'),
  'AgentPolicyController.upsertRule': op(
    'agent.policy.update',
    ADMINS,
    'tenant',
  ),
  'AgentPolicyController.evaluate': op(
    'agent.policy.evaluate',
    ADMINS,
    'tenant',
  ),
  'AgentProposalController.listProposals': op(
    'agent.proposal.read',
    BACK_OFFICE,
    'tenant',
  ),
  'AgentProposalController.approveProposal': op(
    'agent.proposal.approve',
    BACK_OFFICE,
    'tenant',
    ['agent_policy'],
  ),
  'AgentProposalController.applyProposal': op(
    'agent.proposal.apply',
    BACK_OFFICE,
    'tenant',
    ['agent_policy'],
  ),
  'AgentProposalController.batchApplyProposals': op(
    'agent.proposal.apply',
    BACK_OFFICE,
    'tenant',
    ['agent_policy'],
  ),
  'AgentProposalController.resubmitProposal': op(
    'agent.proposal.submit',
    BACK_OFFICE,
    'tenant',
    ['agent_policy'],
  ),
  'AgentProposalController.rejectProposal': op(
    'agent.proposal.reject',
    BACK_OFFICE,
    'tenant',
  ),
  'AgentProposalController.completeProposalManually': op(
    'agent.proposal.apply',
    BACK_OFFICE,
    'tenant',
  ),
  'AgentProposalController.createProposal': op(
    'agent.proposal.create',
    ADMINS,
    'tenant',
    ['agent_policy'],
  ),
  'AgentProposalController.submitPendingAction': op(
    'agent.proposal.submit',
    BACK_OFFICE,
    'tenant',
    ['agent_policy'],
  ),
  'AgentActionLogController.findAll': op('agent.action.read', ADMINS, 'tenant'),
  'AgentActionLogController.findByTraceId': op(
    'agent.action.read',
    ADMINS,
    'tenant',
  ),
  'AgentSupervisionController.listTriage': op(
    'agent.supervision.read',
    BACK_OFFICE,
    'tenant',
  ),
  'AgentSupervisionController.markTriageSeen': op(
    'agent.supervision.read',
    BACK_OFFICE,
    'tenant',
  ),
  'AgentSupervisionController.getSummary': op(
    'agent.supervision.read',
    BACK_OFFICE,
    'tenant',
  ),
  'DomainEventFeedController.list': op(
    'agent.domain_event.read',
    ADMINS,
    'tenant',
  ),
  'DecisionShadowLogController.findAll': op(
    'decision_shadow_log.read',
    ADMINS,
    'tenant',
  ),
  'AuditController.findAll': op('audit.read', ADMINS, 'tenant'),
  'AuditController.findEntityTypes': op('audit.read', ADMINS, 'tenant'),
  'AuditController.getIntegrity': op('audit.read', ADMINS, 'tenant'),
  'AuditController.runIntegrityCheck': op('audit.read', ADMINS, 'tenant'),
  'PushDefaultsController.getRoleDefaults': op(
    'notification.defaults.manage',
    ADMINS,
    'tenant',
  ),
  'PushDefaultsController.updateRoleDefault': op(
    'notification.defaults.manage',
    ADMINS,
    'tenant',
  ),
  'PushDefaultsController.getTeamOverview': op(
    'notification.defaults.manage',
    ADMINS,
    'tenant',
  ),
  'NotificationOutboxReplayController.replayFailed': op(
    'notification.outbox.replay',
    ADMINS,
    'tenant',
  ),
  'OnlineBookingController.getSettings': op(
    'online_booking.settings.read',
    BACK_OFFICE,
    'site',
  ),
  'OnlineBookingController.updateSettings': op(
    'online_booking.settings.manage',
    ADMINS,
    'site',
  ),
  'OnlineBookingController.listAppointmentTypes': op(
    'online_booking.appointment_type.read',
    BACK_OFFICE,
    'tenant',
  ),
  'OnlineBookingController.createAppointmentType': op(
    'online_booking.appointment_type.manage',
    ADMINS,
    'tenant',
  ),
  'OnlineBookingController.updateAppointmentType': op(
    'online_booking.appointment_type.manage',
    ADMINS,
    'tenant',
  ),
  'OnlineBookingRequestsController.list': op(
    'online_booking.request.read',
    BACK_OFFICE,
    'site',
  ),
  'OnlineBookingRequestsController.summary': op(
    'online_booking.request.read',
    BACK_OFFICE,
    'site',
  ),
  'OnlineBookingRequestsController.match': op(
    'online_booking.request.read',
    BACK_OFFICE,
    'site',
  ),
  'OnlineBookingRequestsController.history': op(
    'online_booking.request.read',
    BACK_OFFICE,
    'site',
  ),
  'OnlineBookingRequestsController.accept': op(
    'online_booking.request.decide',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'OnlineBookingRequestsController.reject': op(
    'online_booking.request.decide',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'OnlineBookingRequestsController.setRetentionHold': op(
    'online_booking.request.decide',
    BACK_OFFICE,
    'site',
  ),
  'OnlineBookingRetentionController.status': op(
    'online_booking.settings.read',
    BACK_OFFICE,
    'tenant',
  ),
  'OnlineBookingRetentionController.approve': op(
    'online_booking.settings.manage',
    ADMINS,
    'tenant',
  ),
  'SearchController.search': op('search.global', EVERY_ROLE, 'site'),
  'SearchController.stream': op('search.global', EVERY_ROLE, 'site'),
};
