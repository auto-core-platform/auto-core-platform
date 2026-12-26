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
import { resolveEstimateRecipient } from './workshop-estimate-recipient.js';
import {
  resolveEstimateScope,
  scopedVersionWhere,
  type EstimateScope,
} from './workshop-estimate-scope.js';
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
    const version = await this.loadVersion(versionId, scope);
    const customer = resolveEstimateRecipient(version.estimate.workshop_order);
    const customerHasEmail =
      !!customer?.contact_email_ok && isPlainEmailAddress(customer.email ?? '');
    const connection = await this.usableConnection(
      scope,
      version.legal_entity_id,
    );
    if (!connection) return emptyOptions('NONE', customerHasEmail);
    if (connection.paused_at) return emptyOptions('PAUSED', customerHasEmail);
    const { tablets, tabletsUnavailable } = await listTablets(
      this.provider,
      this.credentials,
      connection,
    );
    return {
      connection: 'READY',
      tablets,
      tabletsUnavailable,
      defaultClientId: defaultClientId(connection, scope.siteId) ?? null,
      customerHasEmail,
      legalEntityId: version.legal_entity_id,
    };
  }

  private async loadVersion(versionId: string, scope: EstimateScope) {
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: scopedVersionWhere(versionId, scope),
      select: {
        legal_entity_id: true,
        estimate: {
          select: {
            workshop_order: {
              select: {
                approver_kind: true,
                customer: { select: { email: true, contact_email_ok: true } },
                bill_to_customer: {
                  select: { email: true, contact_email_ok: true },
                },
                approver_customer: {
                  select: { email: true, contact_email_ok: true },
                },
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
    return version;
  }

  /** The enabled connection of the seller that serves estimates at this site, or null. */
  private async usableConnection(
    scope: EstimateScope,
    legalEntityId: string | null,
  ) {
    if (!legalEntityId) return null;
    const connection = await this.prisma.autosignConnection.findFirst({
      where: {
        tenant_id: scope.tenantId,
        legal_entity_id: legalEntityId,
        enabled: true,
        retired_at: null,
      },
    });
    const servesSite =
      connection &&
      connection.enabled_kinds.includes('WORKSHOP_ESTIMATE') &&
      (connection.site_ids.length === 0 ||
        connection.site_ids.includes(scope.siteId));
    return servesSite ? connection : null;
  }
}

/** The tablets of a connection; an unreachable provider only marks them unavailable. */
export async function listTablets(
  provider: SignatureProviderPort,
  credentials: SignatureConnectionCredentials,
  connection: Parameters<SignatureConnectionCredentials['resolve']>[0],
): Promise<{ tablets: SignatureClient[]; tabletsUnavailable: boolean }> {
  try {
    return {
      tablets: await provider.listClients(credentials.resolve(connection)),
      tabletsUnavailable: false,
    };
  } catch {
    return { tablets: [], tabletsUnavailable: true };
  }
}

export function emptyOptions(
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
