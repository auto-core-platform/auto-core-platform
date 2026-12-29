import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import {
  legacyAccessOfRole,
  PermissionResolver,
} from '../permissions/permission-resolver.js';
import type { RecordGewaehrleistungFollowUpDto } from './follow-up.dto.js';

type ConsentTarget = {
  tenantId: string;
  siteIds: string[];
  saleId: string;
  actorMemberId: string | null;
  actorUserId: string | null;
};

/** Phone consent given or withdrawn while a Gewährleistung case is followed up (AUT-3688). */
@Injectable()
export class FollowUpConsentService {
  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly consent: CustomerConsentService,
    private readonly permissionResolver: PermissionResolver,
  ) {}

  /** Refuses the request before anything is written. */
  async assertAllowed(
    dto: RecordGewaehrleistungFollowUpDto,
    tenantId: string,
  ): Promise<void> {
    if (!dto.grant_phone_consent) return;
    if (dto.revoke_phone_consent) {
      throw new BadRequestException({
        code: 'PICKERL_CONSENT_BLOCKED',
        message: 'Phone consent cannot be granted and revoked in one contact.',
      });
    }
    const user = this.tenantContext.getAuthenticatedUser();
    const access = user?.userId
      ? await this.permissionResolver.resolve(user, {
          userId: user.userId,
          tenantId,
        })
      : legacyAccessOfRole(user?.role);
    if (!access?.permissions.has('customer.consent.record')) {
      throw new ForbiddenException('Missing permission to record consent.');
    }
  }

  /** Writes the consent ledger inside the follow-up transaction, for the customer and site of the sale. */
  async apply(
    tx: Prisma.TransactionClient,
    dto: RecordGewaehrleistungFollowUpDto,
    target: ConsentTarget,
  ): Promise<void> {
    if (!dto.grant_phone_consent && !dto.revoke_phone_consent) return;
    const sale = await tx.vehicleSale.findFirstOrThrow({
      where: {
        id: target.saleId,
        tenant_id: target.tenantId,
        site_id: { in: target.siteIds },
      },
      select: { customer_id: true, site_id: true },
    });
    const base = {
      tenantId: target.tenantId,
      customerId: sale.customer_id,
      actorMemberId: target.actorMemberId,
      actorUserId: target.actorUserId,
      tx,
    };
    if (dto.revoke_phone_consent) {
      await this.consent.revokePhonePickerlConsents(base);
      return;
    }
    await this.consent.grantPhonePickerlConsents({
      ...base,
      textVersion: dto.phone_consent_text_version ?? '',
      textSnapshot: dto.phone_consent_text_snapshot ?? '',
      textLanguage: dto.phone_consent_text_language,
      siteId: sale.site_id,
    });
  }
}
