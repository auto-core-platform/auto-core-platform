import { jest } from '@jest/globals';

const txMarker = { marker: 'transaction-client' };
const upsertMember = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const poolEnd = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
const firebaseAuth = {
  getUserByEmail: jest.fn<(email: string) => Promise<unknown>>(),
  createUser: jest.fn<(input: unknown) => Promise<unknown>>(),
  getUser: jest.fn<(uid: string) => Promise<unknown>>(),
  setCustomUserClaims: jest
    .fn<(uid: string, claims: unknown) => Promise<void>>()
    .mockResolvedValue(undefined),
};

type AsyncFn = (...args: any[]) => Promise<any>;

type FakePrisma = {
  tenant: { findFirst: jest.Mock<AsyncFn> };
  user: { findFirst: jest.Mock<AsyncFn>; create: jest.Mock<AsyncFn>; update: jest.Mock<AsyncFn> };
  tenantMember: { upsert: jest.Mock<AsyncFn> };
  site: { findMany: jest.Mock<AsyncFn> };
  $transaction: jest.Mock<AsyncFn>;
  $disconnect: jest.Mock<AsyncFn>;
};

let fakePrisma: FakePrisma;

class FakePrismaClient {
  constructor() {
    return fakePrisma;
  }
}

jest.unstable_mockModule('dotenv/config', () => ({}));
jest.unstable_mockModule('pg', () => ({
  Pool: class {
    end = poolEnd;
  },
}));
jest.unstable_mockModule('@prisma/adapter-pg', () => ({
  PrismaPg: class {},
}));
jest.unstable_mockModule('@prisma/client', () => ({
  PrismaClient: FakePrismaClient,
  TenantMemberRole: { OWNER: 'OWNER', ADMIN: 'ADMIN', TECH: 'TECH', SALES: 'SALES' },
  EmployeeRole: { MECHANIC: 'MECHANIC' },
  PlatformAdminRole: { SUPER_ADMIN: 'SUPER_ADMIN' },
}));
jest.unstable_mockModule('../src/auth/firebase-admin.js', () => ({
  getFirebaseAdminAuth: () => firebaseAuth,
}));
jest.unstable_mockModule('../src/auth/scope-epoch-access-writes.js', () => ({
  upsertActiveTenantMemberWithMemberEpoch: upsertMember,
  ensureActiveSiteMembershipWithMemberEpoch: jest.fn<AsyncFn>(),
}));

const { runSeedTenantMemberCli } = await import('./seed-tenant-member.js');

function createFakePrisma(): FakePrisma {
  const prisma: FakePrisma = {
    tenant: {
      findFirst: jest
        .fn<AsyncFn>()
        .mockResolvedValue({ id: 'tenant-1', slug: 'uitz', is_active: true }),
    },
    user: {
      findFirst: jest.fn<AsyncFn>().mockImplementation(async (args: any) =>
        args?.include
          ? {
              id: 'user-1',
              firebaseUid: 'fb-1',
              email: 'new@auto.core.at',
              active_tenant_id: 'tenant-1',
              platformAdmin: null,
              memberships: [
                {
                  tenant_id: 'tenant-1',
                  role: 'ADMIN',
                  is_active: true,
                  tenant: { is_active: true },
                },
              ],
            }
          : null,
      ),
      create: jest
        .fn<AsyncFn>()
        .mockResolvedValue({ id: 'user-1', active_tenant_id: 'tenant-1' }),
      update: jest.fn<AsyncFn>(),
    },
    tenantMember: { upsert: jest.fn<AsyncFn>() },
    site: { findMany: jest.fn<AsyncFn>().mockResolvedValue([]) },
    $transaction: jest.fn<AsyncFn>(async (cb: (tx: unknown) => unknown) => cb(txMarker)),
    $disconnect: jest.fn<AsyncFn>().mockResolvedValue(undefined),
  };
  return prisma;
}

describe('runSeedTenantMemberCli', () => {
  const originalUrl = process.env.DATABASE_URL;
  let logSpy: jest.SpiedFunction<typeof console.log>;

  beforeEach(() => {
    process.env.DATABASE_URL = 'postgresql://user:pw@localhost:5432/test';
    fakePrisma = createFakePrisma();
    upsertMember.mockReset().mockResolvedValue({ id: 'membership-1', role: 'ADMIN' });
    poolEnd.mockClear();
    firebaseAuth.setCustomUserClaims.mockClear();
    firebaseAuth.getUserByEmail.mockReset().mockResolvedValue({
      uid: 'fb-1',
      email: 'new@auto.core.at',
    });
    firebaseAuth.getUser.mockReset().mockResolvedValue({ uid: 'fb-1', customClaims: {} });
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
  });

  it('creates the user and the membership through the real $transaction', async () => {
    await runSeedTenantMemberCli([
      '--email=new@auto.core.at',
      '--tenant-slug=uitz',
      '--role=ADMIN',
    ]);

    expect(fakePrisma.user.create).toHaveBeenCalledTimes(1);
    expect(fakePrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(upsertMember).toHaveBeenCalledWith(txMarker, {
      tenantId: 'tenant-1',
      userId: 'user-1',
      role: 'ADMIN',
    });
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('membershipId=membership-1'),
    );
    expect(fakePrisma.$disconnect).toHaveBeenCalled();
    expect(poolEnd).toHaveBeenCalled();
  });

  it('rolls back and rejects when the membership write inside the transaction fails', async () => {
    upsertMember.mockRejectedValue(new Error('membership write failed'));

    await expect(
      runSeedTenantMemberCli(['--email=new@auto.core.at', '--tenant-slug=uitz']),
    ).rejects.toThrow('membership write failed');

    expect(fakePrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(firebaseAuth.setCustomUserClaims).not.toHaveBeenCalled();
    expect(fakePrisma.$disconnect).toHaveBeenCalled();
    expect(poolEnd).toHaveBeenCalled();
  });

  it('rejects invalid arguments with the usage error and creates nothing', async () => {
    await expect(runSeedTenantMemberCli(['--tenant-slug=uitz'])).rejects.toThrow(
      'Missing required --email=<email> argument.',
    );

    expect(firebaseAuth.getUserByEmail).not.toHaveBeenCalled();
    expect(fakePrisma.user.create).not.toHaveBeenCalled();
    expect(fakePrisma.$transaction).not.toHaveBeenCalled();
  });
});
