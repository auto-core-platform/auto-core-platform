import { Injectable } from '@nestjs/common';
import { LegalEntityCountry } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';
import type { TseTaxReportDto } from '../dto/german-register.dto.js';

function address(row: {
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
}): string | null {
  const town = [row.address_zip, row.address_city].filter(Boolean).join(' ');
  return [row.address_street, town].filter(Boolean).join(', ') || null;
}

function iso(date: Date | null): string | null {
  return date?.toISOString() ?? null;
}

/** What § 146a (4) AO asks the dealer to report; ACP does not send it (AUT-4687). */
@Injectable()
export class GermanTaxReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sites: CashRegisterSiteService,
  ) {}

  async forSite(siteId: string): Promise<TseTaxReportDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const where = { tenant_id: tenantId, site_id: siteId };
    const addressFields = {
      name: true,
      address_street: true,
      address_zip: true,
      address_city: true,
    } as const;
    const company = await this.prisma.legalEntity.findFirstOrThrow({
      where: { id: site.legal_entity_id, tenant_id: tenantId },
      select: { ...addressFields, tax_number: true, vat_id: true },
    });
    const place = await this.prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenantId },
      select: addressFields,
    });
    const units = await this.prisma.germanTseUnit.findMany({
      where: { ...where, initialized_at: { not: null } },
      orderBy: { initialized_at: 'asc' },
      select: {
        serial_number: true,
        certification_id: true,
        initialized_at: true,
        disabled_at: true,
      },
    });
    const registers = await this.prisma.cashRegister.findMany({
      where: {
        ...where,
        country: LegalEntityCountry.DE,
        in_use_from: { not: null },
      },
      orderBy: [{ in_use_from: 'asc' }, { name: 'asc' }],
      select: {
        name: true,
        serial_number: true,
        in_use_from: true,
        in_use_until: true,
      },
    });
    return {
      companyName: company.name,
      taxNumber: company.tax_number,
      vatId: company.vat_id,
      companyAddress: address(company),
      siteName: place.name,
      siteAddress: address(place),
      units: units.map((unit) => ({
        serialNumber: unit.serial_number,
        certificationId: unit.certification_id,
        acquiredAt: unit.initialized_at!.toISOString(),
        endedAt: iso(unit.disabled_at),
      })),
      registers: registers.map((register) => ({
        name: register.name,
        serialNumber: register.serial_number,
        acquiredAt: register.in_use_from!.toISOString(),
        endedAt: iso(register.in_use_until),
      })),
    };
  }
}
