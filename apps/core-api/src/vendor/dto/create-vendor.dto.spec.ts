import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateVendorDto } from './create-vendor.dto.js';

async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(CreateVendorDto, payload));
  return errors.map((error) => error.property);
}

describe('CreateVendorDto (AUT-1832)', () => {
  it('accepts a vendor with the name only', async () => {
    expect(await errorsFor({ name: 'Händler ums Eck' })).toEqual([]);
  });

  it('accepts null email and account number', async () => {
    expect(
      await errorsFor({ name: 'X', email: null, accountNumber: null }),
    ).toEqual([]);
  });

  it('still requires a name', async () => {
    expect(await errorsFor({ email: 'a@b.at' })).toEqual(['name']);
  });

  it('still validates the email format when set', async () => {
    expect(await errorsFor({ name: 'X', email: 'kein-email' })).toEqual([
      'email',
    ]);
  });

  it('accepts our own customer number on the vendor, not on a contact, under the global pipe (AUT-1831)', async () => {
    const pipe = createGlobalValidationPipe();
    const meta = { type: 'body' as const, metatype: CreateVendorDto };
    await expect(
      pipe.transform({ name: 'X', ownCustomerNumber: 'KD-4711' }, meta),
    ).resolves.toMatchObject({ ownCustomerNumber: 'KD-4711' });
    await expect(
      pipe.transform(
        { name: 'X', contacts: [{ name: 'H', ownCustomerNumber: 'KD-1' }] },
        meta,
      ),
    ).rejects.toThrow();
  });

  it('rejects an own customer number longer than the account number limit', async () => {
    expect(
      await errorsFor({ name: 'X', ownCustomerNumber: 'K'.repeat(51) }),
    ).toEqual(['ownCustomerNumber']);
  });
});
