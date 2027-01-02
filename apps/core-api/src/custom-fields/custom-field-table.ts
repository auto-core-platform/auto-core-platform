import { CustomFieldEntity, type Prisma } from '@prisma/client';

type RecordWhere = {
  tenant_id: string;
  id?: string | { in: string[] };
  custom_fields?: Prisma.JsonFilter;
};

type RecordValues = { id: string; custom_fields: Prisma.JsonValue };

/** The queries the custom field code runs on the records of any entity. */
export type CustomFieldTable = {
  count(args: { where: RecordWhere }): Promise<number>;
  findFirst(args: {
    where: RecordWhere;
    select: { custom_fields: true };
  }): Promise<Pick<RecordValues, 'custom_fields'> | null>;
  findMany(args: {
    where: RecordWhere;
    select: { id: true; custom_fields?: true };
    orderBy?: { id: 'asc' };
    take?: number;
  }): Promise<RecordValues[]>;
  updateMany(args: {
    where: RecordWhere;
    data: { updatedAt?: Date; custom_fields?: Prisma.InputJsonObject };
  }): Promise<{ count: number }>;
};

/** The table that stores the custom field values of `entity`; an unknown entity is an error. */
export function customFieldTable(
  tx: Prisma.TransactionClient,
  entity: CustomFieldEntity,
): CustomFieldTable {
  switch (entity) {
    case CustomFieldEntity.CUSTOMER:
      return tx.customer as unknown as CustomFieldTable;
    case CustomFieldEntity.VEHICLE:
      return tx.vehicle as unknown as CustomFieldTable;
    case CustomFieldEntity.WORKSHOP_ORDER:
      return tx.workshopOrder as unknown as CustomFieldTable;
    default: {
      const unknownEntity: never = entity;
      throw new Error(`Unknown custom field entity: ${String(unknownEntity)}`);
    }
  }
}
