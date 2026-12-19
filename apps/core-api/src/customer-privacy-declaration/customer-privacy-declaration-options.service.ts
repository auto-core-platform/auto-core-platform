import { Inject, Injectable } from '@nestjs/common';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveConsentScope } from '../customer-consent/customer-consent.controller-context.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SignatureConnectionCredentials } from '../signature/signature-connection-credentials.js';
import {
  SIGNATURE_PROVIDER,
  type SignatureProviderPort,
} from '../signature/signature-provider.port.js';
import type { EstimateSignatureOptionsDto } from '../workshop/dto/estimate-signature-options.dto.js';
import {
  emptyOptions,
  listTablets,
} from '../workshop/workshop-estimate-signature-options.service.js';
import { defaultClientId } from '../workshop/workshop-estimate-signature.service.js';

const KIND = 'CUSTOMER_PRIVACY_DECLARATION' as const;

/** The autosign choices for a privacy declaration: connection state, tablets, default tablet, customer email (AUT-2736). */
@Injectable()
export class CustomerPrivacyDeclarationOptionsService {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SignatureConnectionCredentials)
    private readonly credentials: SignatureConnectionCredentials,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async options(
    customerId: string,
    controllerLegalEntityId: string | undefined,
  ): Promise<EstimateSignatureOptionsDto> {
    const { tenantId, controllerId } = await resolveConsentScope(
      this.prisma,
      this.tenantContext,
      customerId,
      controllerLegalEntityId,
    );
    const customer = await this.prisma.customer.findFirstOrThrow({
      where: { tenant_id: tenantId, id: customerId },
      select: { email: true, contact_email_ok: true },
    });
    const customerHasEmail =
      !!customer.contact_email_ok && isPlainEmailAddress(customer.email ?? '');
    const connection = await this.prisma.autosignConnection.findFirst({
      where: {
        tenant_id: tenantId,
        legal_entity_id: controllerId,
        enabled: true,
        retired_at: null,
      },
    });
    if (!connection?.enabled_kinds.includes(KIND)) {
      return emptyOptions('NONE', customerHasEmail);
    }
    if (connection.paused_at) return emptyOptions('PAUSED', customerHasEmail);
    const siteId = await this.siteContext.getSiteId();
    const { tablets, tabletsUnavailable } = await listTablets(
      this.provider,
      this.credentials,
      connection,
    );
    return {
      connection: 'READY',
      tablets,
      tabletsUnavailable,
      defaultClientId: defaultClientId(connection, siteId) ?? null,
      customerHasEmail,
    };
  }
}
