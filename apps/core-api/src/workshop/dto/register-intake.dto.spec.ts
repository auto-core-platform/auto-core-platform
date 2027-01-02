import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { RegisterIntakeDto } from './register-intake.dto.js';

const base = {
  vin: 'W0L0AHL4877000778',
  plate: 'W-778NEU',
  make: 'Opel',
  model: 'Astra',
  year: 2015,
  firstName: 'Erika',
  lastName: 'Neukundin',
  addressStreet: 'Hauptstraße 1',
  addressZip: '1010',
  addressCity: 'Wien',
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

  it('keeps a valid email (trimmed, lower-cased)', async () => {
    const dto = plainToInstance(RegisterIntakeDto, {
      ...base,
      email: ' MAX@Example.COM ',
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

describe('RegisterIntakeDto vehicle identity (AUT-1948)', () => {
  const { vin: _vin, plate: _plate, ...rest } = base;

  it('accepts a plate without a VIN', async () => {
    const dto = plainToInstance(RegisterIntakeDto, {
      ...rest,
      plate: 'W-778NEU',
    });
    await expect(validate(dto)).resolves.toEqual([]);
  });

  it('accepts a VIN without a plate', async () => {
    const dto = plainToInstance(RegisterIntakeDto, {
      ...rest,
      vin: base.vin,
      plate: ' ',
    });
    await expect(validate(dto)).resolves.toEqual([]);
  });

  it.each([
    ['both missing', {}],
    ['both blank', { vin: ' ', plate: '' }],
  ])('rejects %s', async (_label, extra) => {
    const dto = plainToInstance(RegisterIntakeDto, { ...rest, ...extra });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property).sort()).toEqual(['plate', 'vin']);
  });
});

describe('RegisterIntakeDto non-string identity (AUT-1948)', () => {
  const { vin: _vin, plate: _plate, ...rest } = base;

  it.each([
    ['non-string vin', { vin: 123, plate: 'W-1' }, 'vin'],
    ['non-string plate', { vin: base.vin, plate: 123 }, 'plate'],
  ])('rejects %s', async (_label, extra, property) => {
    const dto = plainToInstance(RegisterIntakeDto, { ...rest, ...extra });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toEqual([property]);
  });
});

describe('RegisterIntakeDto required text (AUT-1946)', () => {
  const pipe = createGlobalValidationPipe();
  const run = (body: unknown) =>
    pipe.transform(body, { type: 'body', metatype: RegisterIntakeDto });

  it('trims valid values', async () => {
    const dto = (await run({
      ...base,
      vin: ' W0L0AHL4877000778 ',
      plate: ' W-778NEU ',
      make: ' Opel ',
      model: ' Astra ',
      firstName: ' Erika ',
      lastName: ' Neukundin ',
    })) as RegisterIntakeDto;
    expect(dto).toMatchObject({
      vin: 'W0L0AHL4877000778',
      plate: 'W-778NEU',
      make: 'Opel',
      model: 'Astra',
      firstName: 'Erika',
      lastName: 'Neukundin',
    });
  });

  it('does not require names when an existing customer is chosen', async () => {
    const dto = (await run({
      ...base,
      firstName: undefined,
      lastName: undefined,
      customerId: 'c-1',
    })) as RegisterIntakeDto;
    expect(dto.customerId).toBe('c-1');
  });
});

describe('RegisterIntakeDto required address (AUT-2479)', () => {
  const fieldsOf = async (input: Record<string, unknown>) =>
    (await validate(plainToInstance(RegisterIntakeDto, input))).map(
      (error) => error.property,
    );

  it.each(['addressStreet', 'addressZip', 'addressCity'])(
    'refuses a new customer without %s',
    async (field) => {
      expect(await fieldsOf({ ...base, [field]: '  ' })).toEqual([field]);
    },
  );

  it('does not ask for an address when an existing customer is picked', async () => {
    const { vin, plate, make, model, year } = base;
    expect(
      await fieldsOf({ vin, plate, make, model, year, customerId: 'cust-1' }),
    ).toEqual([]);
  });
});

describe('RegisterIntakeDto company customer (AUT-3925)', () => {
  const { firstName: _first, lastName: _last, ...rest } = base;
  const company = { ...rest, customerType: 'COMPANY' };
  const invalid = async (body: object) =>
    (await validate(plainToInstance(RegisterIntakeDto, body))).map(
      (e) => e.property,
    );

  it('accepts a company name without a contact person', async () => {
    await expect(
      invalid({
        ...company,
        companyName: 'Muster Bau GmbH',
        firstName: '',
        lastName: ' ',
        vatId: '',
      }),
    ).resolves.toEqual([]);
  });

  it('requires the company name', async () => {
    await expect(invalid({ ...company, companyName: ' ' })).resolves.toEqual([
      'companyName',
    ]);
  });

  it('still requires both names of a private customer', async () => {
    await expect(invalid(rest)).resolves.toEqual(['firstName', 'lastName']);
  });

  it('rejects an unknown customer type', async () => {
    await expect(
      invalid({ ...base, customerType: 'CLUB' }),
    ).resolves.toEqual(['customerType']);
  });
});
