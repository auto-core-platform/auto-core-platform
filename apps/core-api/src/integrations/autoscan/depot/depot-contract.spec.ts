import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import { serializeResult } from '../soap/soap-response.js';
import {
  serializeDepotOrder,
  serializeDepotStorageInfo,
} from './depot-serializer.js';
import type { DepotOrderView } from './depot-view.js';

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

/** Walks a parsed element against its WSDL type: known fields only, in order, every mandatory one present. */
function expectConforms(value: unknown, typeName: string, path = typeName) {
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

const resultOf = (xml: string, operation: string) =>
  (
    parser.parse(xml) as {
      Envelope: { Body: Record<string, Record<string, unknown>> };
    }
  ).Envelope.Body[`${operation}Response`][`${operation}Result`];

const wheel = (dot: string, depth: string | null) => ({
  dot,
  profileDepth: depth,
  damages: depth ? ['Cut', 'Bulge'] : [],
});

const stored: DepotOrderView = {
  id: 'id-stored',
  number: 'TS-000002',
  label: 'Summer 17"',
  season: 'SUMMER',
  status: 'IN_STORAGE',
  dotCodes: [],
  createdAt: new Date('2026-01-02T03:04:05Z'),
  storageCode: 'T-1',
  storageChangedAt: new Date('2026-02-02T03:04:05Z'),
  notes: null,
  damageNotes: '',
  customerName: 'Erika Reifenhold',
  vehicle: { vin: 'WVW123', plate: 'W-12345A', model: 'VW Golf' },
  brand: null,
  model: null,
  dimension: null,
  rimType: 'NONE',
  wheels: {
    FL: wheel('', null),
    FR: wheel('', null),
    RL: wheel('', null),
    RR: wheel('', null),
  },
  allowRemoveFromStorage: true,
  related: null,
};

const full: DepotOrderView = {
  ...stored,
  id: 'id-new',
  number: 'TS-000001',
  status: 'NEW',
  storageCode: '',
  storageChangedAt: null,
  damageNotes: 'Scratch & <rim>',
  brand: 'Michelin',
  model: 'Alpin 6',
  dimension: '205/55 R16 91V',
  rimType: 'ALLOY',
  wheels: {
    FL: wheel('2319', '6.50'),
    FR: wheel('2319', '6.00'),
    RL: wheel('2419', '5.50'),
    RR: wheel('2419', '1.00'),
  },
  allowRemoveFromStorage: false,
  related: stored,
};

describe('depot order responses conform to the WSDL types (AUT-1200)', () => {
  const base = { statusCode: '0', message: 'OK', displayMessage: '' };

  it('GetDepotOrders with a stored related set', () => {
    const xml = serializeResult('GetDepotOrders', base, [
      `<DepotOrders>${serializeDepotOrder(full)}${serializeDepotOrder(stored)}</DepotOrders>`,
    ]);

    expectConforms(resultOf(xml, 'GetDepotOrders'), 'GetDepotOrdersResponse');
    expect(xml).toContain('<StoredRelatedDepotOrder><Id>id-stored</Id>');
    expect(xml).toContain('Scratch &amp; &lt;rim&gt;');
  });

  it('GetDepotOrders without a match is an empty list', () => {
    const xml = serializeResult('GetDepotOrders', base, [
      '<DepotOrders></DepotOrders>',
    ]);

    expectConforms(resultOf(xml, 'GetDepotOrders'), 'GetDepotOrdersResponse');
  });

  it('GetDepotOrderStorageInfo', () => {
    const xml = serializeResult('GetDepotOrderStorageInfo', base, [
      serializeDepotStorageInfo({ code: 'T-1', name: 'Rack T-1' }, [stored]),
    ]);

    expectConforms(
      resultOf(xml, 'GetDepotOrderStorageInfo'),
      'GetDepotOrderStorageInfoResponse',
    );
  });

  it.each([
    'RecordTireConditionsForDepotOrder',
    'RecordWheelSetSpecificationForDepotOrder',
  ] as const)('%s returns the depot order', (operation) => {
    const xml = serializeResult(operation, base, [serializeDepotOrder(full)]);

    expectConforms(resultOf(xml, operation), `${operation}Response`);
  });

  it.each([
    'AssignStorageToDepotOrder',
    'RemoveDepotOrderFromStorage',
  ] as const)('%s carries the response base only', (operation) => {
    const xml = serializeResult(operation, base);

    expectConforms(resultOf(xml, operation), `${operation}Response`);
  });
});
