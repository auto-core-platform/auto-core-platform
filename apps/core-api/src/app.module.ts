import { AutosignModule } from './integrations/autosign/autosign.module.js';
import { SignatureModule } from './signature/signature.module.js';
import { CustomerPrivacyDeclarationModule } from './customer-privacy-declaration/customer-privacy-declaration.module.js';
import {
  MiddlewareConsumer,
  Module,
  NestModule,
  forwardRef,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthThrottlerGuard } from './auth/auth-throttler.guard.js';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller.js';
import { TenantContextWriteGuard } from './auth/tenant-context-write.guard.js';
import { SiteContextWriteGuard } from './auth/site-context-write.guard.js';
import { AccountingWriteGuard } from './permissions/accounting-write.guard.js';
import { AppService } from './app.service.js';
import { TenantContextMiddleware } from './common/services/tenant-context.middleware.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { JwtAuthGuard } from './auth/jwt-auth.guard.js';
import { AUTH_THROTTLER_OPTIONS } from './auth/auth-throttling.js';
import { LANDING_DEMO_THROTTLER_OPTIONS } from './landing-demo-access/landing-demo-access.constants.js';
import { LandingDemoAccessModule } from './landing-demo-access/landing-demo-access.module.js';
import { ONLINE_BOOKING_THROTTLER_OPTIONS } from './online-booking/online-booking.constants.js';
import { ESTIMATE_APPROVAL_THROTTLER_OPTIONS } from './workshop/public-estimate-approval/public-estimate-approval.constants.js';
import { CONSENT_UNSUBSCRIBE_THROTTLER_OPTIONS } from './customer-consent/public-customer-consent-unsubscribe.constants.js';
import { PublicEstimateApprovalHeadersMiddleware } from './workshop/public-estimate-approval/public-estimate-approval.headers.middleware.js';
import { ApiKeyAuthGuard } from './public-api/api-keys/api-key.guard.js';
import { ScannerModule } from './integrations/autoscan/scanner.module.js';
import { PublicApiModule } from './public-api/public-api.module.js';

import { PurchaseModule } from './purchase/purchase.module.js';
import { VendorModule } from './vendor/vendor.module.js';
import { SalesModule } from './sales/sales.module.js';
import { DownPaymentsModule } from './down-payments/down-payments.module.js';
import { CustomerModule } from './customer/customer.module.js';
import { CustomerConsentModule } from './customer-consent/customer-consent.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { GrossProfitModule } from './finance/gross-profit/gross-profit.module.js';
import { LegacyOpenItemModule } from './legacy-document/legacy-open-item.module.js';
import { BankReconciliationModule } from './bank-reconciliation/bank-reconciliation.module.js';
import { DunningModule } from './dunning/dunning.module.js';
import { BrandModule } from './brand/brand.module.js';
import { SalesOrderModule } from './sales/sales-order/sales-order.module.js';
import { CounterPartsModule } from './sales/counter-parts/counter-parts.module.js';
import { PartSupplyModule } from './part-supply/part-supply.module.js';
import { WorkshopModule } from './workshop/workshop.module.js';
import { MechanicModule } from './mechanic/mechanic.module.js';
import { NotificationSenderModule } from './notifications/notification-sender.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { EInvoiceModule } from './e-invoice/e-invoice.module.js';
import { CreditNotesModule } from './credit-notes/credit-notes.module.js';
import { LaborModule } from './labor/labor.module.js';
import { PartsPricingModule } from './parts-pricing/parts-pricing.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { LegacyDocumentModule } from './legacy-document/legacy-document.module.js';
import { VehicleModule } from './vehicle/vehicle.module.js';
import { FollowUpModule } from './follow-up/follow-up.module.js';
import { StaffTaskModule } from './staff-task/staff-task.module.js';
import { VehicleStockModule } from './vehicle-stock/vehicle-stock.module.js';
import { VehicleEquipmentModule } from './vehicle/equipment/vehicle-equipment.module.js';
import { VehicleListingModule } from './vehicle/listing/vehicle-listing.module.js';
import { DashboardRealtimeModule } from './dashboard-realtime/dashboard-realtime.module.js';
import { EmployeeModule } from './employee/employee.module.js';
import { BayModule } from './bay/bay.module.js';
import { StandardFeeModule } from './standard-fee/standard-fee.module.js';
import { SiteModule } from './site/site.module.js';
import { TenantSetupModule } from './tenant-setup/tenant-setup.module.js';
import { MePermissionsModule } from './permissions/me-permissions.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ScopeEpochModule } from './auth/scope-epoch.module.js';
import { PlatformAdminModule } from './platform-admin/platform-admin.module.js';
import { TenantMemberModule } from './tenant-member/tenant-member.module.js';
import { TenantRoleModule } from './tenant-role/tenant-role.module.js';
import { TenantModule } from './tenant/tenant.module.js';
import { VoiceTranslationModule } from './voice-translation/voice-translation.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AgentActionLogModule } from './agent-action-log/agent-action-log.module.js';
import { HrModule } from './hr/hr.module.js';
import { PartsRequisitionModule } from './parts-requisition/parts-requisition.module.js';
import { HealthController } from './health.controller.js';
import { StockTransferModule } from './stock-transfer/stock-transfer.module.js';
import { InventoryCountModule } from './inventory-count/inventory-count.module.js';
import { DocumentBrandingModule } from './document-branding/document-branding.module.js';
import { AppObservabilityModule } from './common/observability/observability.module.js';
import { LoanerFeesModule } from './loaner-vehicles/loaner-fees.module.js';
import { LoanerVehiclesModule } from './loaner-vehicles/loaner-vehicles.module.js';
import { WarrantyClaimModule } from './warranty-claim/warranty-claim.module.js';
import { ImportModule } from './import/import.module.js';
import { TyreStorageModule } from './tyre-storage/tyre-storage.module.js';
import { TyreMeasurementModule } from './tyre-measurement/tyre-measurement.module.js';
import { AgentPolicyModule } from './agent-policy/agent-policy.module.js';
import { AgentProposalModule } from './agent-proposal/agent-proposal.module.js';
import { FindingPhoneAnswerModule } from './finding-phone-answer/finding-phone-answer.module.js';
import { WorkshopCommandModule } from './workshop-command/workshop-command.module.js';
import { AgentSupervisionModule } from './agent-supervision/agent-supervision.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { DecisionModule } from './decision/decision.module.js';
import { DecisionShadowLogModule } from './decision-shadow-log/decision-shadow-log.module.js';
import { DryRunModule } from './dry-run/dry-run.module.js';
import { MarginRuleModule } from './margin-rule/margin-rule.module.js';
import { SettlementModule } from './settlement/settlement.module.js';
import { CashRegisterModule } from './cash-register/cash-register.module.js';
import { SalesOrderCheckoutModule } from './sales/sales-order/sales-order-checkout.module.js';
import { SalesDeliveryModule } from './sales/delivery/sales-delivery.module.js';
import { CollectiveInvoiceModule } from './sales/collective/collective-invoice.module.js';
import { WorkshopOrderCheckoutModule } from './invoices/checkout/workshop-order-checkout.module.js';
import { SearchModule } from './search/search.module.js';
import { DashboardWidgetsModule } from './dashboard-widgets/dashboard-widgets.module.js';
import { SavedViewsModule } from './saved-views/saved-views.module.js';
import { CustomFieldsModule } from './custom-fields/custom-fields.module.js';
import { OnlineBookingModule } from './online-booking/online-booking.module.js';
import { isSchedulerEnabled } from './scheduler/scheduler-enabled.js';
import { WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS } from './workshop/workshop-estimate-preview.throttling.js';
import { INVOICE_PREVIEW_THROTTLER_OPTIONS } from './invoices/invoice-preview.throttling.js';
import { TYRE_SET_RESOLVE_THROTTLER_OPTIONS } from './tyre-storage/tyre-set-resolve.throttling.js';
import { MCP_THROTTLER_OPTIONS } from './mcp/mcp-throttling.js';
import { AUTOSCAN_SOAP_THROTTLER_OPTIONS } from './integrations/autoscan/scanner-throttling.js';
import { PUBLIC_API_THROTTLER_OPTIONS } from './public-api/public-api-throttling.js';
import { SchedulerModule } from './scheduler/scheduler.module.js';

@Module({
  imports: [
    AppObservabilityModule.register(),
    forwardRef(() => PrismaModule),
    EventEmitterModule.forRoot(),
    ...(isSchedulerEnabled() ? [ScheduleModule.forRoot()] : []),
    ThrottlerModule.forRoot([
      AUTH_THROTTLER_OPTIONS,
      ESTIMATE_APPROVAL_THROTTLER_OPTIONS,
      ONLINE_BOOKING_THROTTLER_OPTIONS,
      CONSENT_UNSUBSCRIBE_THROTTLER_OPTIONS,
      LANDING_DEMO_THROTTLER_OPTIONS,
      TYRE_SET_RESOLVE_THROTTLER_OPTIONS,
      WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS,
      INVOICE_PREVIEW_THROTTLER_OPTIONS,
      MCP_THROTTLER_OPTIONS,
      AUTOSCAN_SOAP_THROTTLER_OPTIONS,
      PUBLIC_API_THROTTLER_OPTIONS,
    ]),
    DryRunModule,
    InventoryModule,
    PurchaseModule,
    VendorModule,
    SalesModule,
    DownPaymentsModule,
    CustomerConsentModule,
    CustomerModule,
    FinanceModule,
    LegacyOpenItemModule,
    BankReconciliationModule,
    DunningModule,
    BrandModule,
    SalesOrderModule,
    CounterPartsModule,
    PartSupplyModule,
    WorkshopModule,
    LoanerVehiclesModule,
    LoanerFeesModule,
    WarrantyClaimModule,
    MechanicModule,
    NotificationSenderModule,
    InvoicesModule,
    EInvoiceModule,
    CreditNotesModule,
    LaborModule,
    PartsPricingModule,
    CatalogModule,
    VehicleModule,
    LegacyDocumentModule,
    VehicleStockModule,
    FollowUpModule,
    StaffTaskModule,
    VehicleEquipmentModule,
    VehicleListingModule,
    DashboardRealtimeModule,
    EmployeeModule,
    BayModule,
    StandardFeeModule,
    SiteModule,
    TenantSetupModule,
    MePermissionsModule,
    StockTransferModule,
    InventoryCountModule,
    AuthModule,
    ScopeEpochModule,
    PlatformAdminModule,
    TenantMemberModule,
    TenantRoleModule,
    TenantModule,
    VoiceTranslationModule,
    SettingsModule,
    AuditModule,
    AgentActionLogModule,
    HrModule,
    PartsRequisitionModule,
    DocumentBrandingModule,
    ImportModule,
    TyreStorageModule,
    TyreMeasurementModule,
    MarginRuleModule,
    SettlementModule,
    CashRegisterModule,
    SalesOrderCheckoutModule,
    SalesDeliveryModule,
    CollectiveInvoiceModule,
    WorkshopOrderCheckoutModule,
    SearchModule,
    SavedViewsModule,
    DashboardWidgetsModule,
    CustomFieldsModule,
    OnlineBookingModule,
    AgentPolicyModule,
    AgentProposalModule,
    FindingPhoneAnswerModule,
    WorkshopCommandModule,
    AgentSupervisionModule,
    DecisionModule,
    DecisionShadowLogModule,
    McpModule,
    PublicApiModule,
    ScannerModule,
    AutosignModule,
    SignatureModule,
    CustomerPrivacyDeclarationModule,
    LandingDemoAccessModule,
    SchedulerModule,
    GrossProfitModule,
  ],
  controllers: [AppController, HealthController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: AuthThrottlerGuard,
    },
    // Order matters: API-key authentication must run before the Firebase session guard (ADR-0026).
    {
      provide: APP_GUARD,
      useClass: ApiKeyAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // AUT-2420: interim ACCOUNTING write restriction; must run after JwtAuthGuard sets request.user.
    {
      provide: APP_GUARD,
      useClass: AccountingWriteGuard,
    },
    // AUT-3220: a write from a page that shows another tenant than the active one is rejected.
    {
      provide: APP_GUARD,
      useClass: TenantContextWriteGuard,
    },
    // S32: a request from a page that shows another site than the active one is rejected.
    {
      provide: APP_GUARD,
      useClass: SiteContextWriteGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // The approval headers go first, so the tenant middleware's own answers on the route carry them too.
    consumer
      .apply(PublicEstimateApprovalHeadersMiddleware, TenantContextMiddleware)
      .forRoutes('{*path}');
  }
}
