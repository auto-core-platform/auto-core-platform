import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogAction } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  EInvoiceSellerResponseDto,
  UpdateEInvoiceSellerDto,
} from './dto/e-invoice.dto.js';
import { E_INVOICE_SELLER_DATA_INCOMPLETE_CODE } from './e-invoice-issuance.gate.js';
import {
  currentEInvoiceReleaseId,
  missingReleaseGates,
} from './e-invoice-release-gates.js';
import {
  E_INVOICE_SELLER_SELECT,
  missingSellerFields,
} from './e-invoice-seller.js';

const SELECT = {
  ...E_INVOICE_SELLER_SELECT,
  eInvoiceSetting: true,
  eInvoiceReleaseEvidence: true,
} as const;

@Injectable()
export class EInvoiceSellerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async get(legalEntityId: string): Promise<EInvoiceSellerResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const seller = await this.prisma.legalEntity.findFirst({
      where: { id: legalEntityId, tenant_id: tenantId },
      select: SELECT,
    });
    if (!seller) throw new NotFoundException('Legal entity not found');

    const profileCodes = seller.eInvoiceSetting?.profile_codes ?? [];
    return {
      entitled: seller.eInvoiceSetting?.entitled ?? false,
      enabled: seller.eInvoiceSetting?.enabled ?? false,
      profile_codes: profileCodes,
      seller_contact_name: seller.seller_contact_name,
      electronic_address: seller.electronic_address,
      electronic_address_scheme: seller.electronic_address_scheme,
      payment_means_code: seller.payment_means_code,
      missing_fields: missingSellerFields(seller, profileCodes),
      missing_gates: missingReleaseGates(
        seller.eInvoiceReleaseEvidence,
        currentEInvoiceReleaseId(),
        profileCodes,
      ),
    };
  }

  /**
   * Saves the seller facts. Switching on or adding a profile needs complete facts and current
   * evidence; an active seller can always correct its facts, the issuance gate re-checks them.
   */
  async update(
    legalEntityId: string,
    dto: UpdateEInvoiceSellerDto,
  ): Promise<EInvoiceSellerResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { profile_codes, enabled, ...facts } = dto;
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.legalEntity.findFirst({
        where: { id: legalEntityId, tenant_id: tenantId },
        select: SELECT,
      });
      if (!current) throw new NotFoundException('Legal entity not found');

      const next = { ...current, ...facts };
      assertAddressPair(next);
      if (enabled && needsActivationCheck(current, profile_codes)) {
        assertActivationAllowed(next, profile_codes);
      }

      await tx.legalEntity.updateMany({
        where: { id: legalEntityId, tenant_id: tenantId },
        data: facts,
      });
      await tx.legalEntityEInvoiceSetting.upsert({
        where: {
          tenant_id_legal_entity_id: {
            tenant_id: tenantId,
            legal_entity_id: legalEntityId,
          },
        },
        // Entitlement is platform-controlled and never written here.
        create: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          profile_codes,
          enabled,
        },
        update: { profile_codes, enabled },
      });
      await this.audit.recordTenantMutation(
        {
          entityType: 'LegalEntity',
          entityId: legalEntityId,
          action: AuditLogAction.UPDATE,
          before: {
            e_invoice_enabled: current.eInvoiceSetting?.enabled ?? false,
          },
          after: { e_invoice_enabled: enabled, profile_codes },
        },
        tx,
      );
    });
    return this.get(legalEntityId);
  }
}

function needsActivationCheck(
  current: {
    eInvoiceSetting: { enabled: boolean; profile_codes: string[] } | null;
  },
  profileCodes: string[],
): boolean {
  const setting = current.eInvoiceSetting;
  if (!setting?.enabled || profileCodes.length === 0) return true;
  return profileCodes.some((code) => !setting.profile_codes.includes(code));
}

export function assertAddressPair(values: {
  electronic_address?: string | null;
  electronic_address_scheme?: string | null;
}): void {
  if (
    Boolean(values.electronic_address) !==
    Boolean(values.electronic_address_scheme)
  ) {
    throw new UnprocessableEntityException({
      code: 'E_INVOICE_ADDRESS_INCOMPLETE',
      message: 'An electronic address needs its scheme and vice versa.',
    });
  }
}

function assertActivationAllowed(
  seller: Parameters<typeof missingSellerFields>[0] & {
    eInvoiceSetting: { entitled: boolean } | null;
    eInvoiceReleaseEvidence: Parameters<typeof missingReleaseGates>[0];
  },
  profileCodes: string[],
): void {
  if (!seller.eInvoiceSetting?.entitled) {
    throw new ConflictException({
      code: 'E_INVOICE_NOT_ENTITLED',
      message: 'E-invoicing is not enabled for this legal entity.',
    });
  }
  const missing = missingSellerFields(seller, profileCodes);
  if (profileCodes.length === 0 || missing.length > 0) {
    throw new UnprocessableEntityException({
      code: E_INVOICE_SELLER_DATA_INCOMPLETE_CODE,
      message: `Activation needs a profile and complete seller data: ${missing.join(', ')}.`,
    });
  }
  const gates = missingReleaseGates(
    seller.eInvoiceReleaseEvidence,
    currentEInvoiceReleaseId(),
    profileCodes,
  );
  if (gates.length > 0) {
    throw new ConflictException({
      code: 'E_INVOICE_RELEASE_EVIDENCE_MISSING',
      message: `Release evidence is missing or outdated: ${gates.join(', ')}.`,
    });
  }
}
