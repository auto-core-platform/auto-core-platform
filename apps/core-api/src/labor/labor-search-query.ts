import { BadRequestException, applyDecorators } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';

/** OpenAPI query parameters shared by the labor search and the catalog search. */
export function ApiLaborSearchQuery() {
  return applyDecorators(
    ApiQuery({ name: 'q', required: true, schema: { type: 'string' } }),
    ApiQuery({
      name: 'workshopOrderId',
      required: true,
      schema: { type: 'string' },
    }),
    ApiQuery({
      name: 'makeBrandId',
      required: false,
      schema: { type: 'integer' },
    }),
  );
}

export function parseMakeBrandIdQuery(value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    throw new BadRequestException('makeBrandId must be an integer');
  }
  return parsed;
}
