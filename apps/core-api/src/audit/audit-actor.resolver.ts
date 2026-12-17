import { resolveActorLabel } from '../common/utils/actor-label.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Upper bound for actors matched by a search term (same cap as the record-name search). */
const ACTOR_SEARCH_LIMIT = 50;

export type AuditActor = { name: string | null; email: string };

type ActorClient = Pick<PrismaService, 'tenantMember'>;

/**
 * Audit rows store only `actor_user_id` (AUT-2669). Writers put either the sign-in uid or the database user id
 * there, so both are matched. Names and emails are read from the tenant's members at read time, never stored.
 */
export async function resolveAuditActors(
  prisma: ActorClient,
  tenantId: string,
  ids: Iterable<string | null | undefined>,
): Promise<Map<string, AuditActor>> {
  const wanted = [
    ...new Set([...ids].filter((id): id is string => Boolean(id))),
  ];
  const actors = new Map<string, AuditActor>();
  if (wanted.length === 0) return actors;
  const members = await prisma.tenantMember.findMany({
    where: {
      tenant_id: tenantId,
      user: { OR: [{ firebaseUid: { in: wanted } }, { id: { in: wanted } }] },
    },
    select: {
      user: {
        select: {
          id: true,
          firebaseUid: true,
          email: true,
          firstName: true,
          lastName: true,
          employees: {
            where: { tenant_id: tenantId },
            select: { tenant_id: true, name: true },
          },
        },
      },
    },
  });
  for (const { user } of members) {
    const actor = {
      name: resolveActorLabel(user, tenantId),
      email: user.email,
    };
    actors.set(user.id, actor);
    if (user.firebaseUid) actors.set(user.firebaseUid, actor);
  }
  return actors;
}

/** `actor_user_id` values (both id spellings) of the tenant members whose name or email matches the term. */
export async function findAuditActorIdsByName(
  prisma: ActorClient,
  tenantId: string,
  term: string,
): Promise<string[]> {
  const contains = { contains: term, mode: 'insensitive' as const };
  const members = await prisma.tenantMember.findMany({
    where: {
      tenant_id: tenantId,
      user: {
        OR: [
          { firstName: contains },
          { lastName: contains },
          { email: contains },
        ],
      },
    },
    select: { user: { select: { id: true, firebaseUid: true } } },
    take: ACTOR_SEARCH_LIMIT,
  });
  return members.flatMap(({ user }) =>
    user.firebaseUid ? [user.id, user.firebaseUid] : [user.id],
  );
}

/** Display text of an actor: the name only, never the email (AUT-2558). */
export function actorLabel(actor: AuditActor | undefined): string | null {
  return actor?.name ?? null;
}
