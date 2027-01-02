import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
  type MockInstance,
} from 'vitest';

const txMarker = { marker: 'transaction-client' };
const upsertMember = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const poolEnd = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
const firebaseAuth = {
  getUserByEmail: vi.fn<(email: string) => Promise<unknown>>(),
  createUser: vi.fn<(input: unknown) => Promise<unknown>>(),
  getUser: vi.fn<(uid: string) => Promise<unknown>>(),
  setCustomUserClaims: vi
    .fn<(uid: string, claims: unknown) => Promise<void>>()
    .mockResolvedValue(undefined),
};

type AsyncFn = (...args: any[]) => Promise<any>;

type FakePrisma = {
  tenant: { findFirst: Mock<AsyncFn> };
  user: { findFirst: Mock<AsyncFn>; create: Mock<AsyncFn>; update: Mock<AsyncFn> };
  tenantMember: { upsert: Mock<AsyncFn> };
  site: { findMany: Mock<AsyncFn> };
  $transaction: Mock<AsyncFn>;
  $disconnect: Mock<AsyncFn>;
};

let fakePrisma: FakePrisma;

class FakePrismaClient {
  constructor() {
    return fakePrisma;
  }
}

vi.doMock('dotenv/config', () => ({}));
vi.doMock('pg', () => ({
  Pool: class {
    end = poolEnd;
  },
}));
vi.doMock('@prisma/adapter-pg', () => ({
  PrismaPg: class {},
}));
vi.doMock('@prisma/client', () => ({
  PrismaClient: FakePrismaClient,
  TenantMemberRole: { OWNER: 'OWNER', ADMIN: 'ADMIN', TECH: 'TECH', SALES: 'SALES' },
  EmployeeRole: { MECHANIC: 'MECHANIC' },
  PlatformAdminRole: { SUPER_ADMIN: 'SUPER_ADMIN' },
}));
vi.doMock('../src/auth/firebase-admin.js', () => ({
  getFirebaseAdminAuth: () => firebaseAuth,
}));
vi.doMock('../src/auth/scope-epoch-access-writes.js', () => ({
  upsertActiveTenantMemberWithMemberEpoch: upsertMember,
  ensureActiveSiteMembershipWithMemberEpoch: vi.fn<AsyncFn>(),
}));

const { runSeedTenantMemberCli } = await import('./seed-tenant-member.js');

function createFakePrisma(): FakePrisma {
  const prisma: FakePrisma = {
    tenant: {
      findFirst: vi
        .fn<AsyncFn>()
        .mockResolvedValue({ id: 'tenant-1', slug: 'uitz', is_active: true }),
    },
    user: {
      findFirst: vi.fn<AsyncFn>().mockImplementation(async (args: any) =>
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
      create: vi
        .fn<AsyncFn>()
        .mockResolvedValue({ id: 'user-1', active_tenant_id: 'tenant-1' }),
      update: vi.fn<AsyncFn>(),
    },
    tenantMember: { upsert: vi.fn<AsyncFn>() },
    site: { findMany: vi.fn<AsyncFn>().mockResolvedValue([]) },
    $transaction: vi.fn<AsyncFn>(async (cb: (tx: unknown) => unknown) => cb(txMarker)),
    $disconnect: vi.fn<AsyncFn>().mockResolvedValue(undefined),
  };
  return prisma;
}

describe('runSeedTenantMemberCli', () => {
  const originalUrl = process.env.DATABASE_URL;
  let logSpy: MockInstance<typeof console.log>;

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
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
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
