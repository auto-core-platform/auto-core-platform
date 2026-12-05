import type { PrismaService } from '../prisma/prisma.service.js';
import type { VehiclePickerlBarrierService } from '../vehicle/vehicle-pickerl-barrier.service.js';
import type { McpDocumentReadService } from './mcp-document-read.service.js';
import { decodeMcpKeysetCursor } from './mcp-output.util.js';
import {
  encodeMcpVehicleContextCursor,
  type McpVehicleContextPaginatedSection,
} from './mcp-vehicle-context.mapper.js';

/** Collaborators the section loaders read from; the service passes its injected providers. */
export type VehicleContextSectionDeps = {
  prisma: PrismaService;
  documentReads: McpDocumentReadService;
  pickerlBarriers: VehiclePickerlBarrierService;
};

export function wrapSectionCursor(
  section: McpVehicleContextPaginatedSection,
  nextCursor: string | null,
): string | null {
  if (!nextCursor) {
    return null;
  }
  const keyset = decodeMcpKeysetCursor(nextCursor);
  if (!keyset) {
    return null;
  }
  return encodeMcpVehicleContextCursor({ section, keyset });
}
