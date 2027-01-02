import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { z } from 'zod';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VehiclePickerlBarrierService } from '../vehicle/vehicle-pickerl-barrier.service.js';
import { McpDocumentReadService } from './mcp-document-read.service.js';
import { clampMcpPageSize } from './mcp-output.util.js';
import {
  decodeMcpVehicleContextCursor,
  MCP_VEHICLE_CONTEXT_DISCLAIMER,
  MCP_VEHICLE_CONTEXT_OPERATIONAL_SECTIONS,
  MCP_VEHICLE_CONTEXT_SECTIONS,
  type McpVehicleContextSection,
} from './mcp-vehicle-context.mapper.js';
import {
  fitVehicleContextPayloadToCap,
  type VehicleContextSections,
} from './mcp-vehicle-context-fit.util.js';
import type { getVehicleContextInputSchema } from './mcp-tool-schemas.js';
import type { VehicleContextSectionDeps } from './mcp-vehicle-context.section-context.js';
import { loadDocumentsSection } from './mcp-vehicle-context.section-documents.js';
import { loadInspectionsSection } from './mcp-vehicle-context.section-inspections.js';
import { loadOpenWorkshopSection } from './mcp-vehicle-context.section-open-workshop.js';
import { loadPartyAndDueSections } from './mcp-vehicle-context.section-party-due.js';
import { loadPickerlDue } from './mcp-vehicle-context.section-pickerl.js';
import { loadWarrantyClaimsSection } from './mcp-vehicle-context.section-warranty-claims.js';
import { loadWarrantyPeriodsSection } from './mcp-vehicle-context.section-warranty-periods.js';

type GetVehicleContextInput = z.infer<typeof getVehicleContextInputSchema>;

type SectionUnavailable = {
  state: 'unavailable';
  reason: 'active_site_required';
  message: string;
};

const ACTIVE_SITE_REQUIRED_MESSAGE =
  'An active site is required for this section.';

const DEFAULT_SECTIONS: McpVehicleContextSection[] = [
  ...MCP_VEHICLE_CONTEXT_SECTIONS,
];

function unavailableSection(): SectionUnavailable {
  return {
    state: 'unavailable',
    reason: 'active_site_required',
    message: ACTIVE_SITE_REQUIRED_MESSAGE,
  };
}

@Injectable()
export class McpVehicleContextReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly documentReads: McpDocumentReadService,
    private readonly pickerlBarriers: VehiclePickerlBarrierService,
  ) {}

  private get deps(): VehicleContextSectionDeps {
    return {
      prisma: this.prisma,
      documentReads: this.documentReads,
      pickerlBarriers: this.pickerlBarriers,
    };
  }

  async getVehicleContext(input: GetVehicleContextInput) {
    const tenantId = await this.tenantContext.getTenantId();
    const asOf = new Date();
    const pageSize = clampMcpPageSize(input.pageSize);
    const requested = this.resolveSections(input.sections);
    const continuation = input.cursor
      ? decodeMcpVehicleContextCursor(input.cursor)
      : null;
    if (input.cursor && !continuation) {
      throw new BadRequestException('cursor is invalid');
    }
    if (continuation && !requested.includes(continuation.section)) {
      throw new BadRequestException(
        'cursor section is not included in sections',
      );
    }

    const shouldLoad = (section: McpVehicleContextSection) =>
      !continuation || continuation.section === section;

    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: input.vehicle_id, tenant_id: tenantId },
      select: {
        id: true,
        make: true,
        model: true,
        year: true,
        plate: true,
        vin: true,
        first_registration_date: true,
        pickerl_annual: true,
        hu_au_applies: true,
        hu_au_due_date: true,
      },
    });
    if (!vehicle) {
      throw new NotFoundException(
        `Vehicle with ID ${input.vehicle_id} not found`,
      );
    }

    const siteId = await this.siteContext.findSiteId();
    const sections: VehicleContextSections = {};

    if (requested.includes('identity') && shouldLoad('identity')) {
      sections.identity = {
        state: 'ok',
        data: {
          vehicle: {
            id: vehicle.id,
            make: vehicle.make,
            model: vehicle.model,
            year: vehicle.year,
            plate: vehicle.plate,
            vin: vehicle.vin,
            first_registration_date: vehicle.first_registration_date
              ? vehicle.first_registration_date.toISOString().slice(0, 10)
              : null,
          },
          pickerl_due: await loadPickerlDue(this.deps, tenantId, vehicle, asOf),
        },
      };
    }

    Object.assign(
      sections,
      await loadPartyAndDueSections(
        this.deps,
        requested.filter(shouldLoad),
        tenantId,
        vehicle,
        asOf,
      ),
    );

    if (requested.includes('inspections') && shouldLoad('inspections')) {
      sections.inspections = await loadInspectionsSection(
        this.deps,
        vehicle,
        tenantId,
        pageSize,
        asOf,
        continuation?.section === 'inspections'
          ? (continuation.keyset ?? null)
          : null,
      );
    }

    for (const operational of MCP_VEHICLE_CONTEXT_OPERATIONAL_SECTIONS) {
      if (!requested.includes(operational) || !shouldLoad(operational)) {
        continue;
      }
      if (!siteId) {
        sections[operational] = unavailableSection();
        continue;
      }
      switch (operational) {
        case 'open_workshop':
          sections.open_workshop = await loadOpenWorkshopSection(
            this.deps,
            tenantId,
            siteId,
            vehicle.id,
            pageSize,
            continuation?.section === 'open_workshop'
              ? (continuation.keyset ?? null)
              : null,
          );
          break;
        case 'documents':
          sections.documents = await loadDocumentsSection(
            this.deps,
            tenantId,
            siteId,
            vehicle.id,
            pageSize,
            continuation?.section === 'documents'
              ? (continuation.keyset ?? null)
              : null,
          );
          break;
        case 'warranty_claims':
          sections.warranty_claims = await loadWarrantyClaimsSection(
            this.deps,
            tenantId,
            siteId,
            vehicle.id,
            pageSize,
            continuation?.section === 'warranty_claims'
              ? (continuation.keyset ?? null)
              : null,
          );
          break;
        case 'warranty_periods':
          sections.warranty_periods = await loadWarrantyPeriodsSection(
            this.deps,
            tenantId,
            siteId,
            vehicle.id,
            asOf,
            pageSize,
            continuation?.section === 'warranty_periods'
              ? (continuation.keyset ?? null)
              : null,
          );
          break;
        default:
          break;
      }
    }

    return fitVehicleContextPayloadToCap({
      vehicle_id: vehicle.id,
      as_of: asOf.toISOString(),
      disclaimer: MCP_VEHICLE_CONTEXT_DISCLAIMER,
      site_id: siteId,
      sections,
    });
  }

  private resolveSections(
    sections: McpVehicleContextSection[] | undefined,
  ): McpVehicleContextSection[] {
    if (!sections || sections.length === 0) {
      return DEFAULT_SECTIONS;
    }
    const unique = [...new Set(sections)];
    return unique;
  }
}
