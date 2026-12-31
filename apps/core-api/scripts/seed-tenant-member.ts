import 'dotenv/config';
import {
  EmployeeRole,
  PlatformAdminRole,
  PrismaClient,
  TenantMemberRole,
} from '@prisma/client';
import { isDirectRun } from './is-direct-run.mjs';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { getFirebaseAdminAuth } from '../src/auth/firebase-admin.js';
import {
  ensureActiveSiteMembershipWithMemberEpoch,
  upsertActiveTenantMemberWithMemberEpoch,
  type ScopeEpochMemberWriteTx,
} from '../src/auth/scope-epoch-access-writes.js';

type FirebaseUserRecord = {
  uid: string;
  email?: string | null;
  customClaims?: Record<string, unknown>;
};

type SeedTenantMemberOptions = {
  email: string;
  tenantSlug: string;
  role: TenantMemberRole;
  makeActive: boolean;
};

type SeedTenantMemberResult = {
  email: string;
  tenantSlug: string;
  tenantId: string;
  userId: string;
  firebaseUid: string;
  membershipId: string;
  role: TenantMemberRole;
  activeTenantId: string | null;
  mechanicEmployeeId: string | null;
};

type GrantTechnicianEmployeeLinkResult = {
  employeeId: string;
  created: boolean;
  linkedExisting: boolean;
};

type UserAccessProjection = {
  id: string;
  firebaseUid: string;
  email: string;
  active_tenant_id: string | null;
  platformAdmin: {
    role: PlatformAdminRole;
    is_active: boolean;
  } | null;
  memberships: Array<{
    tenant_id: string;
    role: TenantMemberRole;
    is_active: boolean;
    tenant: { is_active: boolean };
  }>;
};

type SeedTenantMemberDependencies = {
  prisma: {
    tenant: {
      findFirst: (args: { where: { slug: string } }) => Promise<{
        id: string;
        slug: string;
        is_active: boolean;
      } | null>;
    };
    user: {
      findFirst: (args: {
        where: { firebaseUid?: string | null; email?: string };
      }) => Promise<{
        id: string;
        active_tenant_id: string | null;
      } | null>;
      create: (args: {
        data: {
          firebaseUid: string;
          email: string;
          active_tenant_id?: string;
        };
      }) => Promise<{
        id: string;
        active_tenant_id: string | null;
      }>;
      update: (args: {
        where: { id: string };
        data: {
          firebaseUid?: string;
          email?: string;
          active_tenant_id?: string;
        };
      }) => Promise<{
        id: string;
        active_tenant_id: string | null;
      }>;
    };
    tenantMember: {
      upsert: (args: {
        where: {
          tenant_id_user_id: {
            tenant_id: string;
            user_id: string;
          };
        };
        update: {
          role: TenantMemberRole;
          is_active: boolean;
        };
        create: {
          tenant_id: string;
          user_id: string;
          role: TenantMemberRole;
          is_active: boolean;
        };
      }) => Promise<{
        id: string;
        tenant_id: string;
        user_id: string;
        role: TenantMemberRole;
        is_active: boolean;
      }>;
    };
    userAccessProjection: (userId: string) => Promise<UserAccessProjection | null>;
    $transaction: <T>(
      callback: (tx: ScopeEpochMemberWriteTx) => Promise<T>,
    ) => Promise<T>;
    $disconnect?: () => Promise<void>;
  };
  grantSiteMemberships?: (
    tenantId: string,
    userId: string,
  ) => Promise<void>;
  grantTechnicianEmployeeLink?: (
    tenantId: string,
    userId: string,
    email: string,
  ) => Promise<GrantTechnicianEmployeeLinkResult>;
  firebaseAuth: {
    getUserByEmail: (email: string) => Promise<FirebaseUserRecord>;
    createUser: (data: { email: string }) => Promise<FirebaseUserRecord>;
    getUser: (uid: string) => Promise<FirebaseUserRecord>;
    setCustomUserClaims: (
      uid: string,
      claims: Record<string, unknown>,
    ) => Promise<void>;
  };
};

const TENANT_MEMBER_ROLES = ['OWNER', 'ADMIN', 'TECH', 'SALES'] as const;

const KNOWN_TECH_EMPLOYEE_NAMES: Record<string, string> = {
  'grok-bot-tech@auto.core.at': 'Grok Bot',
  'tablet-mechanic@auto.core.at': 'Tablet Mechanic',
};

const DEFAULT_WORK_SCHEDULE_DAYS = [
  { weekday: 1, is_working: true, start_time: '08:00', end_time: '17:00', break_minutes: 60 },
  { weekday: 2, is_working: true, start_time: '08:00', end_time: '17:00', break_minutes: 60 },
  { weekday: 3, is_working: true, start_time: '08:00', end_time: '17:00', break_minutes: 60 },
  { weekday: 4, is_working: true, start_time: '08:00', end_time: '17:00', break_minutes: 60 },
  { weekday: 5, is_working: true, start_time: '08:00', end_time: '17:00', break_minutes: 60 },
  { weekday: 6, is_working: false, start_time: null, end_time: null, break_minutes: 0 },
  { weekday: 7, is_working: false, start_time: null, end_time: null, break_minutes: 0 },
] as const;

export function parseSeedTenantMemberArgs(
  argv: string[],
): SeedTenantMemberOptions {
  const email = readCliOption(argv, '--email');
  const tenantSlug = readCliOption(argv, '--tenant-slug');
  const roleInput = readCliOption(argv, '--role') ?? 'ADMIN';
  const makeActive = hasFlag(argv, '--make-active');

  if (!email) {
    throw new Error('Missing required --email=<email> argument.');
  }

  if (!tenantSlug) {
    throw new Error('Missing required --tenant-slug=<slug> argument.');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedTenantSlug = tenantSlug.trim().toLowerCase();
  const normalizedRole = roleInput.trim().toUpperCase();

  if (!normalizedEmail) {
    throw new Error('Tenant member email must not be empty.');
  }

  if (!normalizedTenantSlug) {
    throw new Error('Tenant slug must not be empty.');
  }

  if (
    !(TENANT_MEMBER_ROLES as readonly string[]).includes(normalizedRole)
  ) {
    throw new Error(
      `Invalid --role value "${roleInput}". Allowed: ${TENANT_MEMBER_ROLES.join(', ')}.`,
    );
  }

  return {
    email: normalizedEmail,
    tenantSlug: normalizedTenantSlug,
    role: normalizedRole as TenantMemberRole,
    makeActive,
  };
}

export async function seedTenantMember(
  options: SeedTenantMemberOptions,
  dependencies: SeedTenantMemberDependencies,
): Promise<SeedTenantMemberResult> {
  const tenant = await dependencies.prisma.tenant.findFirst({
    where: { slug: options.tenantSlug },
  });

  if (!tenant) {
    throw new Error(`Tenant with slug "${options.tenantSlug}" was not found.`);
  }

  const firebaseUser = await resolveFirebaseUser(
    options.email,
    dependencies.firebaseAuth,
  );
  const resolvedEmail = (firebaseUser.email ?? options.email).trim().toLowerCase();

  const existingUser =
    (await dependencies.prisma.user.findFirst({
      where: { firebaseUid: firebaseUser.uid },
    })) ??
    (await dependencies.prisma.user.findFirst({
      where: { email: resolvedEmail, firebaseUid: null },
    }));

  const activeTenantId = options.makeActive
    ? tenant.id
    : existingUser?.active_tenant_id ?? tenant.id;

  const user = existingUser
    ? await dependencies.prisma.user.update({
        where: { id: existingUser.id },
        data: {
          firebaseUid: firebaseUser.uid,
          email: resolvedEmail,
          ...(options.makeActive ? { active_tenant_id: tenant.id } : {}),
        },
      })
    : await dependencies.prisma.user.create({
        data: {
          firebaseUid: firebaseUser.uid,
          email: resolvedEmail,
          active_tenant_id: activeTenantId,
        },
      });

  const membership = await dependencies.prisma.$transaction(async (tx) =>
    upsertActiveTenantMemberWithMemberEpoch(tx, {
      tenantId: tenant.id,
      userId: user.id,
      role: options.role,
    }),
  );

  if (dependencies.grantSiteMemberships) {
    await dependencies.grantSiteMemberships(tenant.id, user.id);
  }

  let mechanicEmployeeId: string | null = null;
  if (options.role === TenantMemberRole.TECH && dependencies.grantTechnicianEmployeeLink) {
    const linkResult = await dependencies.grantTechnicianEmployeeLink(
      tenant.id,
      user.id,
      resolvedEmail,
    );
    mechanicEmployeeId = linkResult.employeeId;
  }

  await syncUserClaims(user.id, dependencies);

  const refreshedUser = await dependencies.prisma.userAccessProjection(user.id);
  const nextActiveTenantId = refreshedUser?.active_tenant_id ?? null;

  return {
    email: resolvedEmail,
    tenantSlug: tenant.slug,
    tenantId: tenant.id,
    userId: user.id,
    firebaseUid: firebaseUser.uid,
    membershipId: membership.id,
    role: membership.role,
    activeTenantId: nextActiveTenantId,
    mechanicEmployeeId,
  };
}

export function resolveTechnicianEmployeeName(email: string): string {
  const normalizedEmail = email.trim().toLowerCase();
  const knownName = KNOWN_TECH_EMPLOYEE_NAMES[normalizedEmail];
  if (knownName) {
    return knownName;
  }

  const localPart = normalizedEmail.split('@')[0] ?? normalizedEmail;
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ');
}

export async function grantTechnicianEmployeeLink(
  tenantId: string,
  userId: string,
  email: string,
  prisma: Pick<
    PrismaClient,
    'employee' | 'employeeWorkSchedule' | 'employeeWorkScheduleDay'
  >,
): Promise<GrantTechnicianEmployeeLinkResult> {
  const employeeName = resolveTechnicianEmployeeName(email);

  const existingLinked = await prisma.employee.findFirst({
    where: { tenant_id: tenantId, user_id: userId },
    select: { id: true },
  });
  if (existingLinked) {
    return {
      employeeId: existingLinked.id,
      created: false,
      linkedExisting: true,
    };
  }

  const unlinkedCandidate = await prisma.employee.findFirst({
    where: {
      tenant_id: tenantId,
      role: EmployeeRole.MECHANIC,
      is_active: true,
      user_id: null,
      name: employeeName,
    },
    select: { id: true },
  });

  if (unlinkedCandidate) {
    await prisma.employee.update({
      where: { id: unlinkedCandidate.id },
      data: { user_id: userId },
    });

    return {
      employeeId: unlinkedCandidate.id,
      created: false,
      linkedExisting: true,
    };
  }

  const created = await prisma.employee.create({
    data: {
      tenant_id: tenantId,
      user_id: userId,
      name: employeeName,
      role: EmployeeRole.MECHANIC,
      is_active: true,
    },
    select: { id: true },
  });

  const effectiveFrom = new Date();
  await prisma.employeeWorkSchedule.create({
    data: {
      tenant_id: tenantId,
      employee_id: created.id,
      effective_from: effectiveFrom,
      days: {
        create: DEFAULT_WORK_SCHEDULE_DAYS.map((day) => ({
          weekday: day.weekday,
          is_working: day.is_working,
          start_time: day.start_time,
          end_time: day.end_time,
          break_minutes: day.break_minutes,
        })),
      },
    },
  });

  return {
    employeeId: created.id,
    created: true,
    linkedExisting: false,
  };
}

export async function runSeedTenantMemberCli(
  argv = process.argv.slice(2),
): Promise<void> {
  const options = parseSeedTenantMemberArgs(argv);
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }

  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma: PrismaClient = new PrismaClient({ adapter });

  const dependencies: SeedTenantMemberDependencies = {
    prisma: {
      tenant: prisma.tenant as never,
      user: prisma.user as never,
      tenantMember: prisma.tenantMember as never,
      userAccessProjection: (userId: string) =>
        prisma.user.findFirst({
          where: { id: userId },
          include: {
            platformAdmin: true,
            memberships: {
              where: {
                is_active: true,
                tenant: { is_active: true },
              },
              orderBy: [{ createdAt: 'asc' }],
              include: {
                tenant: {
                  select: { is_active: true },
                },
              },
            },
          },
        }) as never,
      $transaction: prisma.$transaction.bind(prisma),
      $disconnect: () => prisma.$disconnect(),
    },
    grantSiteMemberships: (tenantId, userId) =>
      grantTenantSiteMemberships(tenantId, userId, prisma),
    grantTechnicianEmployeeLink: (tenantId, userId, email) =>
      grantTechnicianEmployeeLink(tenantId, userId, email, prisma),
    firebaseAuth: getFirebaseAdminAuth(),
  };

  try {
    const result = await seedTenantMember(options, dependencies);

    const mechanicSuffix =
      result.mechanicEmployeeId !== null
        ? `, mechanicEmployeeId=${result.mechanicEmployeeId}`
        : '';

    console.log(
      `Tenant member seeded for ${result.email} (tenant=${result.tenantSlug}, role=${result.role}, userId=${result.userId}, membershipId=${result.membershipId}, activeTenantId=${result.activeTenantId ?? 'null'}${mechanicSuffix}).`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

export function pickPreferredActiveSite<
  T extends { id: string; code: string },
>(sites: T[]): T | undefined {
  return (
    sites.find((site) => site.code === 'MAIN') ??
    sites.find((site) => site.code === 'WIEN') ??
    sites[0]
  );
}

export async function grantTenantSiteMemberships(
  tenantId: string,
  userId: string,
  prisma: Pick<
    PrismaClient,
    'site' | 'siteMembership' | 'user' | 'tenantMember' | '$transaction'
  >,
): Promise<void> {
  const sites = await prisma.site.findMany({
    where: { tenant_id: tenantId, is_active: true },
    select: { id: true, code: true },
    orderBy: { code: 'asc' },
  });

  for (const site of sites) {
    await ensureActiveSiteMembershipWithMemberEpoch(prisma, {
      tenantId,
      userId,
      siteId: site.id,
    });
  }

  const user = await prisma.user.findFirst({
    where: { id: userId },
    select: { active_tenant_id: true, active_site_id: true },
  });

  const preferredSite = pickPreferredActiveSite(sites);

  if (
    user?.active_tenant_id === tenantId &&
    user.active_site_id === null &&
    preferredSite
  ) {
    await prisma.user.update({
      where: { id: userId },
      data: { active_site_id: preferredSite.id },
    });
  }
}

async function resolveFirebaseUser(
  email: string,
  firebaseAuth: SeedTenantMemberDependencies['firebaseAuth'],
): Promise<FirebaseUserRecord> {
  try {
    return await firebaseAuth.getUserByEmail(email);
  } catch (error) {
    if (getFirebaseErrorCode(error) === 'auth/user-not-found') {
      return firebaseAuth.createUser({ email });
    }

    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to resolve Firebase user for ${email}: ${message}`,
      { cause: error },
    );
  }
}

async function syncUserClaims(
  userId: string,
  dependencies: SeedTenantMemberDependencies,
): Promise<void> {
  const user = await dependencies.prisma.userAccessProjection(userId);

  if (!user) {
    throw new Error(`Unable to project claims for user ${userId}.`);
  }

  const activeMembership =
    user.memberships.find(
      (membership) => membership.tenant_id === user.active_tenant_id,
    ) ?? user.memberships[0] ?? null;

  if ((user.active_tenant_id ?? null) !== (activeMembership?.tenant_id ?? null)) {
    await dependencies.prisma.user.update({
      where: { id: user.id },
      data: { active_tenant_id: activeMembership?.tenant_id },
    });
  }

  const firebaseUser = await dependencies.firebaseAuth.getUser(user.firebaseUid);
  const nextClaims = {
    ...(firebaseUser.customClaims ?? {}),
  } as Record<string, unknown>;

  delete nextClaims.tenantId;
  delete nextClaims.role;
  delete nextClaims.platformRole;

  if (activeMembership) {
    nextClaims.tenantId = activeMembership.tenant_id;
    nextClaims.role = activeMembership.role;
  }

  if (user.platformAdmin?.is_active) {
    nextClaims.platformRole = user.platformAdmin.role;
  }

  await dependencies.firebaseAuth.setCustomUserClaims(user.firebaseUid, nextClaims);
}

function readCliOption(argv: string[], flag: string): string | undefined {
  const inlineArg = argv.find((arg) => arg.startsWith(`${flag}=`));
  if (inlineArg) {
    return inlineArg.slice(flag.length + 1);
  }

  const flagIndex = argv.indexOf(flag);
  if (flagIndex >= 0) {
    return argv[flagIndex + 1];
  }

  return undefined;
}

function hasFlag(argv: string[], flag: string): boolean {
  return argv.includes(flag);
}

function getFirebaseErrorCode(error: unknown): string | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    return (error as { code: string }).code;
  }

  return undefined;
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  runSeedTenantMemberCli()
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      console.error(
        error instanceof Error ? error.message : `Unexpected error: ${String(error)}`,
      );
      process.exit(1);
    });
}
