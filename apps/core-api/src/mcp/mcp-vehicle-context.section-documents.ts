import {
  encodeMcpKeysetCursor,
  type McpKeysetCursor,
} from './mcp-output.util.js';
import { type VehicleContextPaginatedSectionResult } from './mcp-vehicle-context-fit.util.js';
import {
  type VehicleContextSectionDeps,
  wrapSectionCursor,
} from './mcp-vehicle-context.section-context.js';

export async function loadDocumentsSection(
  deps: VehicleContextSectionDeps,
  tenantId: string,
  siteId: string,
  vehicleId: string,
  pageSize: number,
  cursor: McpKeysetCursor | null,
): Promise<VehicleContextPaginatedSectionResult> {
  const [documents, total] = await Promise.all([
    deps.documentReads.listDocuments({
      entity_type: 'vehicle',
      entity_id: vehicleId,
      pageSize,
      cursor: cursor ? encodeMcpKeysetCursor(cursor) : undefined,
    }),
    countVehicleDocuments(deps, tenantId, siteId, vehicleId),
  ]);

  return {
    state: 'ok',
    data: documents.data,
    meta: {
      total,
      page_size: documents.meta.page_size,
      next_cursor: wrapSectionCursor('documents', documents.meta.next_cursor),
    },
    truncated: documents.truncated,
    incomplete: documents.meta.next_cursor !== null,
  };
}

export async function countVehicleDocuments(
  deps: VehicleContextSectionDeps,
  tenantId: string,
  siteId: string,
  vehicleId: string,
): Promise<number> {
  const pdfReady = [
    {
      OR: [
        { pdf_archive_key: { not: null } },
        { pdf_storage_key: { not: null } },
      ],
    },
    { pdf_generated_at: { not: null } },
  ];
  const includeKaufvertrag =
    await deps.documentReads.isKaufvertragAtAvailableForMcp();
  const [invoices, creditNotes, workshopOrders, sales] = await Promise.all([
    deps.prisma.invoice.count({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        AND: pdfReady,
      },
    }),
    deps.prisma.creditNote.count({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        pdf_storage_key: { not: null },
        pdf_generated_at: { not: null },
        original_invoice: { vehicle_id: vehicleId },
      },
    }),
    deps.prisma.workshopOrder.count({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        pdf_storage_key: { not: null },
        pdf_generated_at: { not: null },
      },
    }),
    includeKaufvertrag
      ? deps.prisma.vehicleSale.count({
          where: {
            tenant_id: tenantId,
            site_id: siteId,
            vehicle_id: vehicleId,
            kaufvertrag_archive_key: { not: null },
            kaufvertrag_generated_at: { not: null },
          },
        })
      : Promise.resolve(0),
  ]);
  return invoices + creditNotes + workshopOrders + sales;
}
