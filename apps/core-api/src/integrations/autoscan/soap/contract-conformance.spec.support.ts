import { expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';

type TypeDef = {
  sequence: string[];
  mandatory: string[];
  children?: Record<string, string>;
};

const FIXTURE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../test/fixtures/autoscan/contract-types.json',
);
const { types } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
  types: Record<string, TypeDef>;
};

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
});

/** The parsed `<Op>Result` element of a response envelope. */
export function resultOf(xml: string, operation: string): unknown {
  return (
    parser.parse(xml) as {
      Envelope: { Body: Record<string, Record<string, unknown>> };
    }
  ).Envelope.Body[`${operation}Response`][`${operation}Result`];
}

/** Walks a parsed element against its WSDL type: known fields only, in order, every mandatory one present. */
export function expectConforms(
  value: unknown,
  typeName: string,
  path = typeName,
): void {
  const type = types[typeName];
  const record = (value ?? {}) as Record<string, unknown>;
  const present = Object.keys(record);
  for (const field of present) {
    expect([path, type.sequence]).toEqual([
      path,
      expect.arrayContaining([field]),
    ]);
  }
  expect([path, present]).toEqual([
    path,
    type.sequence.filter((field) => present.includes(field)),
  ]);
  for (const field of type.mandatory) {
    expect([path, field, field in record]).toEqual([path, field, true]);
  }
  for (const [field, child] of Object.entries(type.children ?? {})) {
    const nested = record[field];
    if (typeof nested === 'object' && nested !== null) {
      for (const item of Array.isArray(nested) ? nested : [nested]) {
        expectConforms(item, child, `${path}.${field}`);
      }
    }
  }
}
