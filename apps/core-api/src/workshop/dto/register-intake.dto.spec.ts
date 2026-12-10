import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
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

  it('rejects whitespace-only required fields with a field-level code', async () => {
    const blank = {
      ...base,
      vin: '   ',
      plate: ' ',
      make: ' ',
      model: ' ',
      firstName: ' ',
      lastName: ' ',
    };
    const response = await run(blank).then(
      () => {
        throw new Error('expected a 400');
      },
      (error: BadRequestException) => error.getResponse() as Record<string, unknown>,
    );
    expect(response.code).toBe('WORKSHOP_REGISTER_VALIDATION_FAILED');
    const issues = response.field_issues as { field: string; code: string }[];
    expect(issues.map((i) => i.field).sort()).toEqual(
      ['firstName', 'lastName', 'make', 'model', 'plate', 'vin'].sort(),
    );
    expect(issues.every((i) => i.code === 'WORKSHOP_REGISTER_FIELD_BLANK')).toBe(true);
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
