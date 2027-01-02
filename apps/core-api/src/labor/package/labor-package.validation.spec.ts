import { describe, expect, it } from 'vitest';
import { assertValidVersionInput } from './labor-package.validation.js';
import type { LaborPackageVersionInputDto } from '../dto/labor-package.dto.js';

const version = (
  items: Array<Record<string, unknown>>,
  over: Record<string, unknown> = {},
) =>
  ({
    validFrom: '2026-01-01',
    items,
    ...over,
  }) as unknown as LaborPackageVersionInputDto;

const labor = { type: 'LABOR', laborOperationCode: 'OP', quantity: 1 };
const part = { type: 'PART', catalogItemSku: 'SKU', quantity: 2 };
const text = { type: 'TEXT', description: 'Hinweis', quantity: 0 };

describe('assertValidVersionInput', () => {
  it('accepts labor, part and text items', () => {
    expect(() =>
      assertValidVersionInput(version([labor, part, text])),
    ).not.toThrow();
  });

  it.each([
    ['labor without operation', { type: 'LABOR', quantity: 1 }],
    ['labor with a part', { ...labor, catalogItemSku: 'SKU' }],
    ['part without catalog item', { type: 'PART', quantity: 1 }],
    ['part with an operation', { ...part, laborOperationCode: 'OP' }],
    ['labor with zero quantity', { ...labor, quantity: 0 }],
    ['text without description', { ...text, description: ' ' }],
    ['text with a reference', { ...text, laborOperationCode: 'OP' }],
    ['text with quantity', { ...text, quantity: 1 }],
    ['text with a price', { ...text, unitPrice: 5 }],
  ])('rejects %s', (_label, item) => {
    expect(() => assertValidVersionInput(version([labor, item]))).toThrow();
  });

  it('requires a labor or part item', () => {
    expect(() => assertValidVersionInput(version([text]))).toThrow();
  });

  it.each([
    ['inverted validity', { validTo: '2025-01-01' }],
    ['model without make', { fitModel: 'Golf' }],
    ['inverted years', { fitYearFrom: 2020, fitYearTo: 2010 }],
  ])('rejects %s', (_label, over) => {
    expect(() => assertValidVersionInput(version([labor], over))).toThrow();
  });
});
