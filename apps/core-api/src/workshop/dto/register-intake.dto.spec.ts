import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterIntakeDto } from './register-intake.dto.js';

const base = {
  vin: 'W0L0AHL4877000778',
  plate: 'W-778NEU',
  make: 'Opel',
  model: 'Astra',
  year: 2015,
  firstName: 'Erika',
  lastName: 'Neukundin',
};

describe('RegisterIntakeDto optional contact fields', () => {
  it.each([
    ['empty string', { email: '', phone: '' }],
    ['blank string', { email: '   ', phone: '  ' }],
    ['null', { email: null, phone: null }],
    ['missing field', {}],
  ])('accepts %s as "not provided"', async (_label, extra) => {
    const dto = plainToInstance(RegisterIntakeDto, { ...base, ...extra });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.email ?? undefined).toBeUndefined();
    expect(dto.phone ?? undefined).toBeUndefined();
  });

  it('keeps a valid email (trimmed)', async () => {
    const dto = plainToInstance(RegisterIntakeDto, {
      ...base,
      email: ' max@example.com ',
    });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.email).toBe('max@example.com');
  });

  it('rejects an invalid email', async () => {
    const dto = plainToInstance(RegisterIntakeDto, { ...base, email: 'max@' });

    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toEqual(['email']);
  });
});
