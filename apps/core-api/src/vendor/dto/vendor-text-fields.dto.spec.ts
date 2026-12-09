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
    })) as UpdateVendorDto;
    expect(updated.name).toBe('Bosch');
  });

  it.each([
    ['whitespace name', { name: '   ' }],
    ['whitespace accountNumber', { accountNumber: '  ' }],
    ['empty name', { name: '' }],
    ['too long name', { name: 'Z'.repeat(VENDOR_NAME_MAX_LENGTH + 1) }],
    [
      'too long accountNumber',
      { accountNumber: 'Z'.repeat(VENDOR_ACCOUNT_NUMBER_MAX_LENGTH + 1) },
    ],
    ['5000 char name', { name: 'Z'.repeat(5000) }],
  ])('rejects %s with 400 on create and update', async (_n, patch) => {
    await expect(
      validate(CreateVendorDto, { ...valid, ...patch }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate(UpdateVendorDto, patch)).rejects.toBeInstanceOf(
      BadRequestException,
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
