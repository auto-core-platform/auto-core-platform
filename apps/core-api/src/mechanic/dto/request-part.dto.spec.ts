import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import {
  REQUEST_PART_DESCRIPTION_MAX_LENGTH,
  REQUEST_PART_ITEM_NO_MAX_LENGTH,
  RequestPartDto,
} from './request-part.dto.js';

const pipe = createGlobalValidationPipe();
const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: RequestPartDto });
const valid = { itemNo: 'OIL-01', description: 'Oil filter', qty: 1 };

describe('RequestPartDto (AUT-1485)', () => {
  it('trims itemNo and description', async () => {
    const dto = (await validate({
      ...valid,
      itemNo: '  OIL-01 ',
      description: '  Oil filter  ',
    })) as RequestPartDto;
    expect(dto.itemNo).toBe('OIL-01');
    expect(dto.description).toBe('Oil filter');
  });

  it.each([
    ['empty strings', { itemNo: '', description: '' }],
    ['whitespace only', { itemNo: '   ', description: '   ' }],
    ['empty description', { description: '' }],
    ['whitespace description', { description: '   ' }],
    ['missing description', { description: undefined }],
    [
      'too long description',
      { description: 'x'.repeat(REQUEST_PART_DESCRIPTION_MAX_LENGTH + 1) },
    ],
    [
      'too long itemNo',
      { itemNo: 'x'.repeat(REQUEST_PART_ITEM_NO_MAX_LENGTH + 1) },
    ],
  ])('rejects %s with 400', async (_name, patch) => {
    await expect(validate({ ...valid, ...patch })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it.each([
    ['omitted itemNo', { itemNo: undefined }],
    ['empty itemNo', { itemNo: '' }],
    ['whitespace itemNo', { itemNo: '  ' }],
  ])(
    'accepts %s: the part number is optional (AUT-1484)',
    async (_name, patch) => {
      const dto = (await validate({ ...valid, ...patch })) as RequestPartDto;
      expect(dto.itemNo ?? '').toBe('');
    },
  );

  it('accepts values at the length limits unchanged', async () => {
    const itemNo = 'x'.repeat(REQUEST_PART_ITEM_NO_MAX_LENGTH);
    const description = 'x'.repeat(REQUEST_PART_DESCRIPTION_MAX_LENGTH);
    const dto = (await validate({
      ...valid,
      itemNo,
      description,
    })) as RequestPartDto;
    expect(dto).toMatchObject({ itemNo, description });
  });
});

describe('RequestPartDto description error codes (AUT-2318)', () => {
  it.each([
    [
      'blank itemNo and description',
      { itemNo: '   ', description: '   ' },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      'empty itemNo and description',
      { itemNo: '', description: '' },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      'blank description',
      { description: '   ' },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      'too long description',
      { description: 'x'.repeat(REQUEST_PART_DESCRIPTION_MAX_LENGTH + 1) },
      'PART_REQUEST_DESCRIPTION_TOO_LONG',
    ],
  ])('rejects %s with a coded 400', async (_name, patch, issueCode) => {
    const error = (await validate({ ...valid, ...patch }).catch(
      (e: unknown) => e,
    )) as BadRequestException;
    expect(error.getResponse()).toMatchObject({
      code: 'PART_REQUEST_VALIDATION_FAILED',
      field_issues: [{ field: 'description', code: issueCode }],
    });
  });
});
