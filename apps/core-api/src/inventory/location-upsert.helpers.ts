import { Prisma } from '@prisma/client';
type LocationDb = Pick<Prisma.TransactionClient, 'storageLocation'>;

/**
 * Upsert by (tenant, site, code). Codes are unique only among non-deleted locations, so a
 * deleted location with the same code is ignored unless `matchDeleted` asks for it (seeds that
 * manage deleted rows too). Replaces the former compound-unique upsert.
 */
export async function upsertLocationByCode<
  TCreate extends Prisma.StorageLocationUncheckedCreateInput,
>(
  db: LocationDb,
  where: { tenant_id: string; site_id: string; code: string },
  create: TCreate,
  update: Prisma.StorageLocationUncheckedUpdateInput,
  options: { matchDeleted?: boolean } = {},
) {
  const find = () =>
    db.storageLocation.findFirst({
      where: {
        tenant_id: where.tenant_id,
        site_id: where.site_id,
        code: where.code,
        ...(options.matchDeleted ? {} : { deletedAt: null }),
      },
      orderBy: { deletedAt: { sort: 'asc', nulls: 'first' } },
    });
  const existing = await find();
  if (existing) {
    return db.storageLocation.update({
      where: { id: existing.id },
      data: update,
    });
  }
  try {
    return await db.storageLocation.create({ data: create });
  } catch (error) {
    // A concurrent writer created it between the lookup and the insert: take theirs.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const raced = await find();
      if (raced) {
        return db.storageLocation.update({
          where: { id: raced.id },
          data: update,
        });
      }
    }
    throw error;
  }
}
