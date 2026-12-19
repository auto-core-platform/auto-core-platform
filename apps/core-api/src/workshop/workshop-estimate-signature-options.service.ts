import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SignatureConnectionCredentials } from '../signature/signature-connection-credentials.js';
import {
  SIGNATURE_PROVIDER,
  type SignatureClient,
  type SignatureProviderPort,
} from '../signature/signature-provider.port.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import type { EstimateSignatureOptionsDto } from './dto/estimate-signature-options.dto.js';
import { resolveEstimateScope } from './workshop-estimate-scope.js';
import { defaultClientId } from './workshop-estimate-signature.service.js';

/** The autosign choices of one estimate version: connection state, tablets, default tablet, customer email. */
@Injectable()
export class WorkshopEstimateSignatureOptionsService {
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

  async options(versionId: string): Promise<EstimateSignatureOptionsDto> {
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: {
        id: versionId,
        tenant_id: scope.tenantId,
        estimate: { site_id: scope.siteId },
      },
      select: {
        legal_entity_id: true,
        estimate: {
          select: {
            workshop_order: {
              select: {
                customer: { select: { email: true, contact_email_ok: true } },
              },
            },
          },
        },
      },
    });
    if (!version) {
      throw new NotFoundException({
        code: 'ESTIMATE_VERSION_NOT_FOUND',
        message: 'Workshop estimate version not found',
      });
    }
    const customer = version.estimate.workshop_order.customer;
    const customerHasEmail =
      !!customer?.contact_email_ok && isPlainEmailAddress(customer.email ?? '');
    const connection = version.legal_entity_id
      ? await this.prisma.autosignConnection.findFirst({
          where: {
            tenant_id: scope.tenantId,
            legal_entity_id: version.legal_entity_id,
            enabled: true,
            retired_at: null,
          },
        })
      : null;
    const usable =
      connection &&
      connection.enabled_kinds.includes('WORKSHOP_ESTIMATE') &&
      (connection.site_ids.length === 0 ||
        connection.site_ids.includes(scope.siteId));
    if (!connection || !usable) {
      return empty('NONE', customerHasEmail);
    }
    if (connection.paused_at) {
      return empty('PAUSED', customerHasEmail);
    }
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
      defaultClientId: defaultClientId(connection, scope.siteId) ?? null,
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
