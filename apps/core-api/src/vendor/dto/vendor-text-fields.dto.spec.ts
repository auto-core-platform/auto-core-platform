import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import {
  CreateVendorDto,
  VENDOR_ACCOUNT_NUMBER_MAX_LENGTH,
  VENDOR_NAME_MAX_LENGTH,
} from './create-vendor.dto.js';
import { UpdateVendorDto } from './update-vendor.dto.js';

const pipe = createGlobalValidationPipe();
const validate = (metatype: new () => object, body: unknown) =>
  pipe.transform(body, { type: 'body', metatype });
const valid = { name: 'Bosch', email: 'a@b.at', accountNumber: 'K-1' };

describe('Vendor DTO text fields (AUT-1834)', () => {
  it('trims name and accountNumber on create and update', async () => {
    const created = (await validate(CreateVendorDto, {
      ...valid,
      name: '  Bosch ',
      accountNumber: ' K-1  ',
    })) as CreateVendorDto;
    expect(created.name).toBe('Bosch');
    expect(created.accountNumber).toBe('K-1');
    const updated = (await validate(UpdateVendorDto, {
      name: '  Bosch ',
      accountNumber: ' K-2 ',
    })) as UpdateVendorDto;
    expect(updated.name).toBe('Bosch');
    expect(updated.accountNumber).toBe('K-2');
  });

  const BLANK = 'VENDOR_FIELD_BLANK';
  const TOO_LONG = 'VENDOR_FIELD_TOO_LONG';
  const bodyOf = async (metatype: new () => object, body: unknown) => {
    try {
      await validate(metatype, body);
    } catch (error) {
      return (error as BadRequestException).getResponse();
    }
    throw new Error('expected a 400');
  };

  it.each([
    ['whitespace name', { name: '   ' }, 'name', BLANK],
    [
      'whitespace accountNumber',
      { accountNumber: '  ' },
      'accountNumber',
      BLANK,
    ],
    ['empty name', { name: '' }, 'name', BLANK],
    [
      'too long name',
      { name: 'Z'.repeat(VENDOR_NAME_MAX_LENGTH + 1) },
      'name',
      TOO_LONG,
    ],
    [
      'too long accountNumber',
      { accountNumber: 'Z'.repeat(VENDOR_ACCOUNT_NUMBER_MAX_LENGTH + 1) },
      'accountNumber',
      TOO_LONG,
    ],
    ['5000 char name', { name: 'Z'.repeat(5000) }, 'name', TOO_LONG],
  ])(
    'rejects %s with 400, code and field issue on create and update',
    async (_n, patch, field, code) => {
      const expected = {
        code: 'VENDOR_VALIDATION_FAILED',
        field_issues: [{ field, code }],
      };
      expect(await bodyOf(CreateVendorDto, { ...valid, ...patch })).toEqual(
        expect.objectContaining(expected),
      );
      expect(await bodyOf(UpdateVendorDto, patch)).toEqual(
        expect.objectContaining(expected),
      );
    },
  );

  it('reports a missing name as blank only, not as too long', async () => {
    expect(
      await bodyOf(CreateVendorDto, { email: 'a@b.at', accountNumber: 'K-1' }),
    ).toEqual(
      expect.objectContaining({
        field_issues: [{ field: 'name', code: BLANK }],
      }),
    );
  });

  it('accepts values at the limits', async () => {
    const dto = (await validate(CreateVendorDto, {
      ...valid,
      name: 'Z'.repeat(VENDOR_NAME_MAX_LENGTH),
      accountNumber: 'Z'.repeat(VENDOR_ACCOUNT_NUMBER_MAX_LENGTH),
    })) as CreateVendorDto;
    expect(dto.name).toHaveLength(VENDOR_NAME_MAX_LENGTH);
    expect(dto.accountNumber).toHaveLength(VENDOR_ACCOUNT_NUMBER_MAX_LENGTH);
  });
});

describe('Vendor contact name or role (AUT-3713)', () => {
  const bodies = [
    [CreateVendorDto, valid],
    [UpdateVendorDto, {}],
  ] as const;

  it.each([
    ['a role and no name', { role: 'Bestellannahme', phone: '+43 1 555' }],
    ['a role and an empty name', { name: '', role: 'Bestellannahme' }],
    ['a name only', { name: 'Huber' }],
  ])('accepts %s on create and update', async (_n, contact) => {
    for (const [metatype, base] of bodies) {
      await expect(
        validate(metatype, { ...base, contacts: [contact] }),
      ).resolves.toMatchObject({ contacts: [contact] });
    }
  });

  it.each([
    ['a whitespace name', { name: '   ' }],
    ['whitespace name and role', { name: '  ', role: ' ', phone: '+43 1' }],
    ['a phone only', { phone: '+43 1 555' }],
    ['a null name and no role', { name: null, role: null }],
  ])('rejects %s with a field issue at the name', async (_n, contact) => {
    for (const [metatype, base] of bodies) {
      await expect(
        validate(metatype, { ...base, contacts: [contact] }),
      ).rejects.toMatchObject({
        response: {
          code: 'VENDOR_VALIDATION_FAILED',
          field_issues: [
            {
              field: 'contacts.0.name',
              code: 'VENDOR_CONTACT_NAME_OR_ROLE_REQUIRED',
            },
          ],
        },
      });
    }
  });
});
