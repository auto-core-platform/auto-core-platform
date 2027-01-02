import {
  BACK_OFFICE_ACCOUNTING,
  BACK_OFFICE_DEMO_ACCOUNTING,
  EVERY_ROLE,
  apiKey,
  classified,
  ownSession,
} from './operation-helpers.js';
import type { OperationTable } from './operation-types.js';

/** Push is open to mechanic-mode sessions (AUT-2212). */
const PUSH_READ_ROLES = [...BACK_OFFICE_DEMO_ACCOUNTING, 'TECH'] as const;
const PUSH_WRITE_ROLES = [...BACK_OFFICE_ACCOUNTING, 'TECH'] as const;

export const CLASSIFIED_OPERATIONS: OperationTable = {
  'AppController.getHello': classified(
    'session',
    'Authenticated greeting. No tenant data, no tenant role required.',
    BACK_OFFICE_DEMO_ACCOUNTING,
  ),
  'AppController.getSentryError': classified(
    'session',
    'Debug route. Answers 404 unless ENABLE_SENTRY_DEBUG_ROUTE is set.',
    BACK_OFFICE_DEMO_ACCOUNTING,
  ),
  'HealthController.getHealth': classified(
    'public',
    'Unauthenticated liveness probe.',
  ),
  'AutoscanSoapController.handle': classified(
    'service_job',
    'autoscan SOAP endpoint. No session; ScannerAuthGuard checks the Basic credentials and the AuthenticationToken, and each operation checks the linked user (ADR-0044).',
  ),
  'AuthController.getMe': ownSession(
    'Own session. Resolves the memberships and active tenant. Mechanic-accessible.',
    EVERY_ROLE,
  ),
  'AuthController.switchTenant': ownSession(
    'Authorized context selection among the own memberships.',
    BACK_OFFICE_DEMO_ACCOUNTING,
  ),
  'AuthController.scopeContext': ownSession(
    'Fresh IdP-checked session handshake that mints the authoritative scope context.',
    EVERY_ROLE,
  ),
  'AuthController.logout': ownSession(
    'Ends the current session lineage for scope-context continuity.',
    EVERY_ROLE,
  ),
  'AuthLocalePreferencesController.getPreferences': ownSession(
    'Own locale preferences. Interactive user only, also for platform admins.',
    EVERY_ROLE,
  ),
  'AuthLocalePreferencesController.patchPreferences': ownSession(
    'Own locale preferences. Interactive user only, also for platform admins.',
    EVERY_ROLE,
  ),
  'MeSiteController.listMySites': ownSession(
    'Own site memberships. Mechanic-accessible.',
    EVERY_ROLE,
  ),
  'MeSiteController.getSiteSetup': classified(
    'session',
    'Setup state of the own tenant and the names of its owners or admins, for a member without a site. Mechanic-accessible.',
    EVERY_ROLE,
  ),
  'MeSiteController.setActiveSite': ownSession(
    'Authorized context selection among the own site memberships.',
    EVERY_ROLE,
  ),
  'MePermissionsController.getPermissions': ownSession(
    'Own effective permissions. Mechanic-accessible.',
    EVERY_ROLE,
  ),
  'PushController.listDevices': classified(
    'session',
    'Own push devices of the signed-in user.',
    PUSH_READ_ROLES,
  ),
  'PushController.registerDevice': ownSession(
    'Own push devices of the signed-in user.',
    PUSH_WRITE_ROLES,
  ),
  'PushController.revokeDevice': ownSession(
    'Own push devices of the signed-in user.',
    PUSH_WRITE_ROLES,
  ),
  'PushController.getPreferences': classified(
    'session',
    'Own push preferences of the signed-in user.',
    PUSH_READ_ROLES,
  ),
  'PushController.updatePreferences': classified(
    'session',
    'Own push preferences of the signed-in user.',
    PUSH_WRITE_ROLES,
  ),
  'PushController.sendTest': classified(
    'session',
    'Test push to the own devices.',
    PUSH_WRITE_ROLES,
  ),
  'PlatformAdminController.findAll': classified(
    'platform_admin',
    'Platform super-admin only. Tenant provisioning, outside tenant roles.',
  ),
  'PlatformAdminController.create': classified(
    'platform_admin',
    'Platform super-admin only. Tenant provisioning, outside tenant roles.',
  ),
  'PlatformAdminController.listMembers': classified(
    'platform_admin',
    'Platform super-admin only. Read-only member list of one explicit tenant.',
  ),
  'PlatformAdminController.inviteAdmin': classified(
    'platform_admin',
    'Platform super-admin only. Invites the first tenant admin into an explicit tenant.',
  ),
  'PlatformAdminController.resendInvite': classified(
    'platform_admin',
    'Platform super-admin only. Resends an open invitation of one explicit tenant, role unchanged.',
  ),
  'PlatformAdminController.reactivateMember': classified(
    'platform_admin',
    'Platform super-admin only. Reactivates a deactivated member of an explicit tenant.',
  ),
  'PlatformAdminController.update': classified(
    'platform_admin',
    'Platform super-admin only. Tenant provisioning, outside tenant roles.',
  ),
  'PlatformAdminController.findHistory': classified(
    'platform_admin',
    'Platform super-admin only. Platform change history of one tenant.',
  ),
  'PlatformSessionController.getSession': classified(
    'platform_admin',
    'Platform super-admin only. Platform session without a tenant membership.',
  ),
  'AdminLogLevelController.getLogLevel': classified(
    'platform_admin',
    'Platform super-admin only. Runtime log level.',
  ),
  'AdminLogLevelController.updateLogLevel': classified(
    'platform_admin',
    'Platform super-admin only. Runtime log level.',
  ),
  'LandingDemoAccessController.submit': classified(
    'public',
    'Landing-page demo sign-up. Honeypot, throttle and email-hash limits.',
  ),
  'PublicEstimateApprovalController.read': classified(
    'public',
    'Customer estimate approval by signed token. Throttled.',
  ),
  'PublicEstimateApprovalController.quote': classified(
    'public',
    'Price a task selection of an estimate by signed token. Read-only, throttled.',
  ),
  'PublicEstimateApprovalController.contact': classified(
    'public',
    'Workshop phone number behind a signed estimate token. Throttled.',
  ),
  'PublicEstimateApprovalController.ask': classified(
    'public',
    'Customer question on a signed estimate token. Throttled.',
  ),
  'PublicEstimateApprovalController.readWithdrawal': classified(
    'public',
    'Withdrawal period of the order behind a link; the token is the credential (AUT-4239).',
  ),
  'PublicEstimateApprovalController.withdraw': classified(
    'public',
    'Withdrawal from a distance contract without login, as the law requires (AUT-4239).',
  ),
  'PublicEstimateApprovalController.decide': classified(
    'public',
    'Customer estimate approval by signed token. Throttled.',
  ),
  'PublicEstimateApprovalController.readTyrePhoto': classified(
    'public',
    'Customer estimate tyre photo by signed token. Throttled.',
  ),
  'PublicEstimateApprovalController.readPdf': classified(
    'public',
    'PDF of a decided estimate by signed token. Throttled.',
  ),
  'PublicOnlineBookingController.getProfile': classified(
    'public',
    'Site profile and bookable types by public slug. Per-IP throttle, generic 404, no customer data.',
  ),
  'PublicOnlineBookingController.listSlots': classified(
    'public',
    'Free booking slots by public slug. Per-IP throttle, generic 404, no customer data.',
  ),
  'OnlineBookingPublicController.challenge': classified(
    'public',
    'Public online booking by site slug. Per-IP throttle, generic 404 when off.',
  ),
  'OnlineBookingPublicController.submit': classified(
    'public',
    'Public online booking by site slug. ALTCHA, per-IP throttle, generic 404 when off.',
  ),
  'OnlineBookingPublicController.verify': classified(
    'public',
    'Public online booking by site slug. Email code, idempotency key, per-IP throttle, generic 404 when off.',
  ),
  'OnlineBookingPublicController.resendCode': classified(
    'public',
    'Public online booking by site slug. New email code for an unverified request, 60 s and 3x limit, per-IP throttle, generic 404 when off.',
  ),
  'PublicCustomerConsentUnsubscribeController.unsubscribe': classified(
    'public',
    'Customer unsubscribe by signed token. Throttled.',
  ),
  'McpController.handleMcp': classified(
    'mcp_gateway',
    'Guard-exempt transport. Authenticates the bearer session itself and admits OWNER, ADMIN and SALES. Tools are mapped in the MCP table.',
  ),
  'InvoicesController.generatePdfWorker': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and task-tenant guards.',
  ),
  'CreditNotesController.generatePdfWorker': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and task-tenant guards.',
  ),
  'WorkshopOrderPdfController.generatePdfWorker': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and task-tenant guards.',
  ),
  'WorkshopEstimateController.generatePdfWorker': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and task-tenant guards.',
  ),
  'WarrantyClaimController.generatePdfWorker': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and task-tenant guards.',
  ),
  'VehicleSaleController.generateKaufvertragPdfWorker': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and task-tenant guards.',
  ),
  'WorkshopEstimateDecidedConsumerWorkerController.run': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and consumer-task guards.',
  ),
  'NotificationOutboxWorkerController.deliver': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and notification-task guards.',
  ),
  'SignatureDispatchWorkerController.run': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and signature-dispatch task guards.',
  ),
  'ImportWorkerController.runWorker': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and import-task guards.',
  ),
  'ImportPurgeWorkerController.runWorker': classified(
    'service_job',
    'Cloud Tasks worker. Cloud Tasks identity and import-purge guards.',
  ),
  'InternalCronController.invoke': classified(
    'service_job',
    'Scheduler call. Cron OIDC identity and HTTP cron mode guards.',
  ),
  'PublicAppointmentsController.request': apiKey(
    'appointments:write',
    'workshop.order.create',
    'Public API v1. Tenant API key with the appointments:write scope. Runs the MCP write pipeline, PROPOSE only.',
    BACK_OFFICE_ACCOUNTING,
  ),
  'PublicAppointmentsController.slots': apiKey(
    'appointments:write',
    'workshop.order.read',
    'Public API v1. Tenant API key with the appointments:write scope. Free slots only, no bay.',
  ),
  'PublicCustomersController.list': apiKey(
    'customers:read',
    'customer.read',
    'Public API v1. Tenant API key with the customers:read scope.',
  ),
  'PublicCustomersController.findOne': apiKey(
    'customers:read',
    'customer.read',
    'Public API v1. Tenant API key with the customers:read scope.',
  ),
  'PublicVehiclesController.list': apiKey(
    'vehicles:read',
    'vehicle.read',
    'Public API v1. Tenant API key with the vehicles:read scope.',
  ),
  'PublicVehiclesController.findOne': apiKey(
    'vehicles:read',
    'vehicle.read',
    'Public API v1. Tenant API key with the vehicles:read scope.',
  ),
  'PublicInvoicesController.list': apiKey(
    'invoices:read',
    'invoice.read',
    'Public API v1. Tenant API key with the invoices:read scope.',
  ),
  'PublicInvoicesController.findOne': apiKey(
    'invoices:read',
    'invoice.read',
    'Public API v1. Tenant API key with the invoices:read scope.',
  ),
  'PublicWorkshopOrdersController.list': apiKey(
    'workshop-orders:read',
    'workshop.order.read',
    'Public API v1. Tenant API key with the workshop-orders:read scope.',
  ),
  'PublicWorkshopOrdersController.findOne': apiKey(
    'workshop-orders:read',
    'workshop.order.read',
    'Public API v1. Tenant API key with the workshop-orders:read scope.',
  ),
  'PublicStockController.list': apiKey(
    'stock:read',
    'stock.read',
    'Public API v1. Tenant API key with the stock:read scope.',
  ),
};
