import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/common.module.js';
import { CustomerConsentModule } from '../customer-consent/customer-consent.module.js';
import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { AutosignModule } from '../integrations/autosign/autosign.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SignatureModule } from '../signature/signature.module.js';
import { CustomerPrivacyDeclarationController } from './customer-privacy-declaration.controller.js';
import { CustomerPrivacyDeclarationOptionsService } from './customer-privacy-declaration-options.service.js';
import { CustomerPrivacyDeclarationService } from './customer-privacy-declaration.service.js';
import { CustomerPrivacyPaperService } from './customer-privacy-paper.service.js';
import { PrivacyDeclarationSignatureHandler } from './privacy-declaration-signature.handler.js';

/**
 * Privacy declaration signature (ADR-0049 §6, AUT-2734): routes to request and read declarations, and the subject
 * handler the signature core calls to build the document and to write the customer's choices back.
 */
@Module({
  imports: [
    PrismaModule,
    CommonModule,
    AuditModule,
    DomainEventStoreModule,
    CustomerConsentModule,
    SignatureModule,
    AutosignModule,
  ],
  controllers: [CustomerPrivacyDeclarationController],
  providers: [
    CustomerPrivacyDeclarationService,
    CustomerPrivacyDeclarationOptionsService,
    CustomerPrivacyPaperService,
    PrivacyDeclarationSignatureHandler,
  ],
})
export class CustomerPrivacyDeclarationModule {}
