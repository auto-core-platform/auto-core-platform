import { expect } from 'vitest';
import { BadRequestException, type Type } from '@nestjs/common';
import { createGlobalValidationPipe } from '../validation.pipe.js';

const pipe = createGlobalValidationPipe();

/** Runs a body or query through the global validation pipe, as the controller sees it. */
export function runDto(
  metatype: Type<unknown>,
  value: unknown,
  type: 'body' | 'query' = 'body',
) {
  return pipe.transform(value, { type, metatype });
}

/** The 400 response of the global validation pipe for an invalid input. */
export async function dtoRejection(
  metatype: Type<unknown>,
  value: unknown,
  type: 'body' | 'query' = 'body',
) {
  const error = await runDto(metatype, value, type).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse();
}
