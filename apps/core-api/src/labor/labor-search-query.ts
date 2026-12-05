import {
  BadRequestException,
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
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

export interface LaborSearchParams {
  query?: string;
  workshopOrderId?: string;
  makeBrandId?: number;
}

/** The `q`, `workshopOrderId` and `makeBrandId` query parameters of a labor search. */
export const LaborSearch = createParamDecorator(
  (_data: unknown, context: ExecutionContext): LaborSearchParams => {
    const { q, workshopOrderId, makeBrandId } = context
      .switchToHttp()
      .getRequest<Request>().query as Record<string, string | undefined>;
    return {
      query: q,
      workshopOrderId,
      makeBrandId: parseMakeBrandIdQuery(makeBrandId),
    };
  },
);
