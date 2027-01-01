import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SystemPrismaShutdown } from '../prisma/system-prisma-shutdown.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { CustomerAdvertisingBlockController } from './customer-advertising-block.controller.js';
import { CustomerAdvertisingBlockService } from './customer-advertising-block.service.js';
import { CustomerContactHintService } from './customer-contact-hint.service.js';
import { CustomerConsentController } from './customer-consent.controller.js';
import { CustomerConsentNewAddressService } from './customer-consent-new-address.service.js';
import { CustomerConsentOutboundUnsubscribeService } from './customer-consent-outbound-unsubscribe.service.js';
import { CustomerConsentSignatureLedgerService } from './customer-consent-signature-ledger.service.js';
import { CustomerConsentRetentionService } from './customer-consent-retention.service.js';
import { CustomerConsentTemplateGrantService } from './customer-consent-template-grant.service.js';
import { CustomerConsentService } from './customer-consent.service.js';
import { PublicCustomerConsentUnsubscribeController } from './public-customer-consent-unsubscribe.controller.js';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [
    CustomerConsentController,
    CustomerAdvertisingBlockController,
    PublicCustomerConsentUnsubscribeController,
  ],
  providers: [
    CustomerAdvertisingBlockService,
    CustomerContactHintService,
    CustomerConsentService,
    CustomerConsentTemplateGrantService,
    CustomerConsentNewAddressService,
    CustomerConsentOutboundUnsubscribeService,
    CustomerConsentRetentionService,
    CustomerConsentSignatureLedgerService,
    SystemPrismaService,
    SystemPrismaShutdown,
  ],
  exports: [
    CustomerContactHintService,
    CustomerConsentService,
    CustomerConsentOutboundUnsubscribeService,
    CustomerConsentRetentionService,
    CustomerConsentSignatureLedgerService,
  ],
})
export class CustomerConsentModule {}
