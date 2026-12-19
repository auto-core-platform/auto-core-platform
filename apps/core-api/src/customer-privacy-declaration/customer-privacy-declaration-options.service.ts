import { Inject, Injectable } from '@nestjs/common';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  assertCustomerInTenant,
  resolveConsentActorMemberId,
  resolveControllerLegalEntityId,
} from '../customer-consent/customer-consent.controller-context.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SignatureConnectionCredentials } from '../signature/signature-connection-credentials.js';
import {
  SIGNATURE_PROVIDER,
  type SignatureClient,
  type SignatureProviderPort,
} from '../signature/signature-provider.port.js';
import type { EstimateSignatureOptionsDto } from '../workshop/dto/estimate-signature-options.dto.js';
import { defaultClientId } from '../workshop/workshop-estimate-signature.service.js';

const KIND = 'CUSTOMER_PRIVACY_DECLARATION' as const;

/** The autosign choices for a privacy declaration: connection state, tablets, default tablet, customer email (AUT-2736). */
@Injectable()
export class CustomerPrivacyDeclarationOptionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
    @Inject(SignatureConnectionCredentials)
    private readonly credentials: SignatureConnectionCredentials,
  ) {}

  async options(
    customerId: string,
    controllerLegalEntityId: string | undefined,
  ): Promise<EstimateSignatureOptionsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await assertCustomerInTenant(this.prisma, tenantId, customerId);
    const controllerId = await resolveControllerLegalEntityId(
      this.prisma,
      tenantId,
      controllerLegalEntityId,
    );
    await resolveConsentActorMemberId(
      this.prisma,
      this.tenantContext,
      tenantId,
      controllerId,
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
      return empty('NONE', customerHasEmail);
    }
    if (connection.paused_at) return empty('PAUSED', customerHasEmail);
    const siteId = await this.siteContext.getSiteId();
    let tablets: SignatureClient[] = [];
    let tabletsUnavailable = false;
    try {
      tablets = await this.provider.listClients(
        this.credentials.resolve(connection),
      );
    } catch {
      tabletsUnavailable = true;
    }
    return {
      connection: 'READY',
      tablets,
      tabletsUnavailable,
      defaultClientId: defaultClientId(connection, siteId) ?? null,
      customerHasEmail,
    };
  }
}

function empty(
  connection: 'NONE' | 'PAUSED',
  customerHasEmail: boolean,
): EstimateSignatureOptionsDto {
  return {
    connection,
    tablets: [],
    tabletsUnavailable: false,
    defaultClientId: null,
    customerHasEmail,
  };
}
