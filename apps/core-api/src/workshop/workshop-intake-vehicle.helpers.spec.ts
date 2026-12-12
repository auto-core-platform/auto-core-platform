import { computeCustomerId } from './workshop-intake-vehicle.helpers.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';

function buildPrisma() {
  return {
    customer: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'cust-new' }),
    },
  };
}

const compute = (prisma: ReturnType<typeof buildPrisma>, dto: object) =>
  computeCustomerId(prisma as never, 'tenant-1', dto as RegisterIntakeDto);

describe('computeCustomerId name rule (AUT-2229)', () => {
  it('rejects a whitespace-only name with CUSTOMER_NAME_REQUIRED and creates no customer', async () => {
    const prisma = buildPrisma();
    await expect(
      compute(prisma, { firstName: '   ', lastName: '  ' }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_NAME_REQUIRED' },
    });
    expect(prisma.customer.create).not.toHaveBeenCalled();
  });

  it('rejects a missing name', async () => {
    const prisma = buildPrisma();
    await expect(compute(prisma, {})).rejects.toMatchObject({
      response: { code: 'CUSTOMER_NAME_REQUIRED' },
    });
    expect(prisma.customer.create).not.toHaveBeenCalled();
  });

  it('creates the customer with trimmed names when one name is present', async () => {
    const prisma = buildPrisma();
    await expect(
      compute(prisma, {
        firstName: '  ',
        lastName: ' Muster ',
        createNewCustomer: true,
      }),
    ).resolves.toBe('cust-new');
    expect(prisma.customer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        first_name: '',
        last_name: 'Muster',
      }),
    });
  });
});
