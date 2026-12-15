import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { RequestPartDto } from './request-part.dto.js';

const pipe = createGlobalValidationPipe();
const run = async (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: RequestPartDto });

describe('RequestPartDto description (AUT-2318)', () => {
  it.each([
    [
      { itemNo: '   ', description: '   ', qty: 1 },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      { itemNo: '', description: '', qty: 1 },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      { itemNo: 'X-1', description: '   ', qty: 1 },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      { description: 'a'.repeat(501), qty: 1 },
      'PART_REQUEST_DESCRIPTION_TOO_LONG',
    ],
  ])('rejects %j with a coded 400', async (body, issueCode) => {
    const error = (await run(body).catch(
      (e: unknown) => e,
    )) as BadRequestException;
    expect(error.getResponse()).toMatchObject({
      code: 'PART_REQUEST_VALIDATION_FAILED',
      field_issues: [{ field: 'description', code: issueCode }],
    });
  });

  it('accepts and trims a valid description', async () => {
    await expect(
      run({ description: '  Filter ', qty: 1 }),
    ).resolves.toMatchObject({
      description: 'Filter',
    });
  });
});
