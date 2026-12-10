import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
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
});
