import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCustomerDto } from '../../customer/dto/create-customer.dto.js';
import { SubmitBookingRequestDto } from '../../online-booking/dto/online-booking-public.dto.js';
import { PublicAppointmentCustomerDto } from '../../public-api/v1/dto/public-appointments.dto.js';
import {
  CreateSiteDto,
  UpdateLegalEntityDto,
  UpdateSiteDto,
} from '../../site/dto/site.dto.js';
import {
  CreateVendorDto,
  VendorContactDto,
} from '../../vendor/dto/create-vendor.dto.js';
import { UpdateVendorDto } from '../../vendor/dto/update-vendor.dto.js';
import { RegisterIntakeDto } from '../../workshop/dto/register-intake.dto.js';
import { createGlobalValidationPipe } from '../validation.pipe.js';

const pipe = createGlobalValidationPipe();
const rejection = async (metatype: new () => object, body: unknown) =>
  (
    (await pipe
      .transform(body, { type: 'body', metatype })
      .catch((e: unknown) => e)) as BadRequestException
  ).getResponse();

const SITE = { legalEntityId: 'le', name: 'Site' };

describe('site code format (create)', () => {
  it.each(['qa24 r12!', 'A B', 'A/B', 'Ä1'])('rejects %j', async (code) => {
    expect(await rejection(CreateSiteDto, { ...SITE, code })).toEqual(
      expect.objectContaining({
        field_issues: [{ field: 'code', code: 'invalid_format' }],
      }),
    );
  });

  it.each(['GRZ_2', 'grz-2', 'X'.repeat(32)])('accepts %j', async (code) => {
    const ok = (await pipe.transform(
      { ...SITE, code },
      { type: 'body', metatype: CreateSiteDto },
    )) as { code: string };
    expect(ok.code).toBe(code);
  });

  it('rejects a 33 character code', async () => {
    expect(
      await rejection(CreateSiteDto, { ...SITE, code: 'X'.repeat(33) }),
    ).toEqual(
      expect.objectContaining({
        field_issues: [{ field: 'code', code: 'MASTER_DATA_FIELD_TOO_LONG' }],
      }),
    );
  });

  it('update has no code field, other fields stay editable', async () => {
    const ok = (await pipe.transform(
      { name: 'Graz' },
      { type: 'body', metatype: UpdateSiteDto },
    )) as { name: string };
    expect(ok.name).toBe('Graz');
  });
});

describe.each([
  ['street', 'addressStreet', 200],
  ['city', 'addressCity', 120],
  ['zip', 'addressZip', 20],
])('site address %s length', (_l, field, limit) => {
  it.each([
    ['create', CreateSiteDto, { ...SITE, code: 'S1' }],
    ['update', UpdateSiteDto, {}],
  ] as const)('%s: limit ok, limit + 1 rejected', async (_m, dto, rest) => {
    const ok = (await pipe.transform(
      { ...rest, [field]: 'x'.repeat(limit) },
      { type: 'body', metatype: dto },
    )) as Record<string, string>;
    expect(ok[field]).toHaveLength(limit);
    expect(
      await rejection(dto, { ...rest, [field]: 'x'.repeat(limit + 1) }),
    ).toEqual(
      expect.objectContaining({
        field_issues: [{ field, code: 'too_long' }],
      }),
    );
  });
});

const phoneErrors = async (dto: new () => object, body: object) =>
  (await validate(plainToInstance(dto, body)))
    .filter((e) => e.property === 'phone')
    .map((e) => e.property);

describe.each([
  ['customer', CreateCustomerDto],
  ['vendor create', CreateVendorDto],
  ['vendor update', UpdateVendorDto],
  ['vendor contact', VendorContactDto],
  ['legal entity update', UpdateLegalEntityDto],
  ['intake', RegisterIntakeDto],
  ['online booking', SubmitBookingRequestDto],
  ['public appointment', PublicAppointmentCustomerDto],
] as const)('shared phone rule (%s)', (_label, dto) => {
  it.each(['abc', '12345', '+43 <1>', '12.345.678'])(
    'rejects %j',
    async (phone) => {
      expect(await phoneErrors(dto, { phone })).toEqual(['phone']);
    },
  );

  it.each(['+43 1 234567', '0664/123 45 67', '(01) 234-567'])(
    'accepts %j',
    async (phone) => {
      expect(await phoneErrors(dto, { phone })).toEqual([]);
    },
  );

  it('does not require the phone, so legacy rows stay editable', async () => {
    expect(await phoneErrors(dto, {})).toEqual([]);
  });
});
