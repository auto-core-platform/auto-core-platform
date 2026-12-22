import { describe, expect, it } from 'vitest'
import { formatLineDecimal, parseLineDecimal, type LineDecimalKind } from './line-decimal'

describe('line decimal input', () => {
  it.each<[LineDecimalKind, string, number]>([
    ['price', '1.200', 1200],
    ['price', '1.200,50', 1200.5],
    ['price', '12,50', 12.5],
    ['price', '-5', -5],
    ['qty', '1.500', 1500],
    ['qty', '1,5', 1.5],
    ['qty', '1.5', 1.5],
    ['qty', '0.500', 0.5],
    ['qty', '1.500,25', 1500.25],
    ['qty', '-2', -2],
  ])('reads %s %j as %d', (kind, raw, value) => {
    expect(parseLineDecimal(kind, raw)).toEqual({ value, error: null })
  })

  // The input table of AUT-3354 (sales order line, typed as written in Austria).
  it.each<[LineDecimalKind, string, number]>([
    ['price', '1.200', 1200],
    ['price', '1.200,00', 1200],
    ['price', '1200', 1200],
    ['price', '1200,00', 1200],
    ['price', '1.234,56', 1234.56],
    ['price', '1234,56', 1234.56],
    ['price', '12.5', 12.5],
    ['qty', '1.500', 1500],
    ['qty', '2.000', 2000],
    ['qty', '1.234,5', 1234.5],
  ])('AUT-3354: reads %s %j as %d', (kind, raw, value) => {
    expect(parseLineDecimal(kind, raw)).toEqual({ value, error: null })
  })

  it.each<[LineDecimalKind, string, string]>([
    ['price', '1e3', 'format'],
    ['price', '12,345', 'format'],
    ['price', '', 'required'],
    ['price', '100.000.000', 'tooLarge'],
    ['qty', '1e3', 'format'],
    ['qty', '1,2345', 'format'],
    ['qty', '-', 'format'],
  ])('rejects %s %j (%s)', (kind, raw, error) => {
    expect(parseLineDecimal(kind, raw)).toEqual({ value: Number.NaN, error })
  })

  it('writes German field text that reads back as the same value', () => {
    expect(formatLineDecimal('price', 1200)).toBe('1.200,00')
    expect(formatLineDecimal('price', -5)).toBe('-5,00')
    expect(formatLineDecimal('qty', 1500)).toBe('1.500')
    expect(formatLineDecimal('qty', 1.5)).toBe('1,5')
    expect(formatLineDecimal('qty', Number.NaN)).toBe('')
  })
})
