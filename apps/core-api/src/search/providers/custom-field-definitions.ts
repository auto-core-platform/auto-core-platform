import type { CustomFieldEntity } from '@prisma/client';
import { MAX_CUSTOM_FIELDS_PER_ENTITY } from '../../custom-fields/custom-fields.constants.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { SearchContext } from '../search.types.js';

/** Searchable custom fields of one entity; empty for id lookups and tenants with custom fields disabled. */
export async function findSearchableCustomFields(
  prisma: PrismaService,
  ctx: SearchContext,
  entity: CustomFieldEntity,
) {
  if (ctx.query.kind === 'uuid') return [];
  return prisma.customFieldDefinition.findMany({
    where: {
      tenant_id: ctx.tenantId,
      entity,
      archived: false,
      searchable: true,
      tenant: { custom_fields_enabled: true },
    },
    orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
    take: MAX_CUSTOM_FIELDS_PER_ENTITY,
    select: {
      key: true,
      label: true,
      type: true,
      options: true,
      archived: true,
      searchable: true,
    },
  });
}
