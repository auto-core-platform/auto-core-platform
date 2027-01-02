import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { VehicleController } from './vehicle.controller.js';
import { VehiclePickerlDueController } from './vehicle-pickerl-due.controller.js';
import { VehicleHuAuController } from './vehicle-hu-au.controller.js';
import { VehicleHuAuConversionService } from './vehicle-hu-au-conversion.service.js';
import { VehicleNovaController } from './vehicle-nova.controller.js';
import { VehicleInspectionRecordController } from './vehicle-inspection-record.controller.js';
import { VehiclePartyController } from './vehicle-party.controller.js';
import { VehiclePartyService } from './vehicle-party.service.js';
import { VehicleOldPayerController } from './vehicle-old-payer.controller.js';
import { VehicleOldPayerService } from './vehicle-old-payer.service.js';
import { VehicleNoticeController } from './vehicle-notice.controller.js';
import { VehicleNoticeService } from './vehicle-notice.service.js';
import { VehicleNoticeContactService } from './vehicle-notice-contact.service.js';
import { VehicleInspectionRecordService } from './vehicle-inspection-record.service.js';
import {
  SandboxVehicleIdentityProvider,
  VEHICLE_IDENTITY_PROVIDER,
} from './vehicle-identity.provider.js';
import { VehicleIdentityService } from './vehicle-identity.service.js';
import {
  DisabledEurotaxAtVehicleValuationProvider,
  VEHICLE_VALUATION_PROVIDER,
} from './vehicle-valuation.provider.js';
import { VehicleValuationService } from './vehicle-valuation.service.js';
import { VehicleService } from './vehicle.service.js';
import { VehiclePersistenceService } from './vehicle-persistence.service.js';
import { VehiclePickerlDueService } from './vehicle-pickerl-due.service.js';
import { VehiclePickerlBarrierService } from './vehicle-pickerl-barrier.service.js';
import { VehicleWriteService } from './vehicle-write.service.js';
import { NovaCalculationService } from './nova-calculation.service.js';
import { InspectionExchangeModule } from '../inspection-exchange/inspection-exchange.module.js';
import { EffectiveCapabilitiesModule } from '../common/country-pack/effective-capabilities.module.js';
import { CustomerConsentModule } from '../customer-consent/customer-consent.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { VehicleLifecycleController } from './lifecycle/vehicle-lifecycle.controller.js';
import { VehicleLifecycleService } from './lifecycle/vehicle-lifecycle.service.js';
import { VehicleListService } from './vehicle-list.service.js';
import { VehicleMileageController } from './vehicle-mileage.controller.js';
import { VehicleMileageService } from './vehicle-mileage.service.js';
import { InvoiceReadScopeService } from '../sales/invoice-read-scope.service.js';
import { VehicleDocumentController } from '../vehicle-document/vehicle-document.controller.js';
import { VehicleDocumentService } from '../vehicle-document/vehicle-document.service.js';
import { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import { VehicleFileService } from '../vehicle-document/vehicle-file.service.js';

@Module({
  imports: [
    PrismaModule,
    InspectionExchangeModule,
    EffectiveCapabilitiesModule,
    CustomerConsentModule,
    AuditModule,
    CustomFieldsModule,
    ScopeContextModule,
  ],
  controllers: [
    // Literal paths (nova/calculate, pickerl-due) must register before VehicleController's GET :id.
    // This order also keeps the path order of the generated OpenAPI file.
    VehicleNovaController,
    VehiclePickerlDueController,
    VehicleHuAuController,
    VehicleController,
    VehicleLifecycleController,
    VehicleMileageController,
    VehicleInspectionRecordController,
    VehiclePartyController,
    VehicleOldPayerController,
    VehicleNoticeController,
    VehicleDocumentController,
  ],
  providers: [
    VehicleService,
    VehicleListService,
    VehicleLifecycleService,
    VehicleMileageService,
    VehiclePersistenceService,
    VehicleWriteService,
    VehiclePickerlDueService,
    VehicleHuAuConversionService,
    VehiclePickerlBarrierService,
    InvoiceReadScopeService,
    NovaCalculationService,
    VehicleInspectionRecordService,
    VehiclePartyService,
    VehicleOldPayerService,
    VehicleNoticeService,
    VehicleNoticeContactService,
    VehicleIdentityService,
    VehicleValuationService,
    VehicleDocumentStorage,
    VehicleDocumentService,
    VehicleFileService,
    SandboxVehicleIdentityProvider,
    {
      provide: VEHICLE_IDENTITY_PROVIDER,
      useExisting: SandboxVehicleIdentityProvider,
    },
    DisabledEurotaxAtVehicleValuationProvider,
    {
      provide: VEHICLE_VALUATION_PROVIDER,
      useExisting: DisabledEurotaxAtVehicleValuationProvider,
    },
  ],
  exports: [
    VehicleService,
    VehiclePickerlBarrierService,
    NovaCalculationService,
  ],
})
export class VehicleModule {}
