import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import { parseSoapCall } from './soap-xml.js';
import {
  serializeFault,
  serializeField,
  serializeHealth,
  serializeResult,
} from './soap-response.js';

const FIXTURES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../test/fixtures/autoscan',
);
const fixture = (name: string) => readFileSync(resolve(FIXTURES, name), 'utf8');

type TypeDef = {
  sequence: string[];
  mandatory: string[];
  enums?: Record<string, string[]>;
};
const { namespace, types } = JSON.parse(fixture('contract-types.json')) as {
  namespace: string;
  types: Record<string, TypeDef>;
};

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
});

/** The `<Op>Result` (or the fault) of a response envelope, with the namespace of its wrapper element. */
function resultOf(xml: string, operation: string) {
  const body = (
    parser.parse(xml) as { Envelope: { Body: Record<string, any> } }
  ).Envelope.Body;
  const wrapper = body[`${operation}Response`] as Record<string, any>;
  return {
    namespace: xml.includes(`<${operation}Response xmlns="${namespace}">`)
      ? namespace
      : undefined,
    result: wrapper[`${operation}Result`] as Record<string, string>,
  };
}

/** Checks a result against a contract type: only known fields, in sequence order, every mandatory one present. */
function expectConforms(result: Record<string, string>, type: TypeDef) {
  const present = Object.keys(result);
  for (const field of present) {
    expect(type.sequence).toContain(field);
  }
  expect(present).toEqual(type.sequence.filter((f) => present.includes(f)));
  for (const field of type.mandatory) {
    expect(typeof result[field]).toBe('string');
    expect(result[field]).not.toBe('');
  }
  for (const [field, allowed] of Object.entries(type.enums ?? {})) {
    expect(allowed).toContain(result[field]);
  }
}

describe('autoscan contract fixtures (AS-1b)', () => {
  it('parses the published request shapes', () => {
    expect(parseSoapCall(fixture('get-health.request.xml'))).toEqual({
      operation: 'GetHealth',
      request: {},
    });
    const call = parseSoapCall(fixture('get-articles.request.xml'));
    expect(call.operation).toBe('GetArticles');
    expect(Object.keys(call.request)).toEqual(
      expect.arrayContaining(types['RequestBase'].mandatory),
    );
  });

  it('keeps the stored response examples conformant to the WSDL types', () => {
    const health = resultOf(
      fixture('get-health.response.healthy.xml'),
      'GetHealth',
    );
    expect(health.namespace).toBe(namespace);
    expectConforms(health.result, types['HealthResponse']);

    const error = resultOf(
      fixture('business-error.response.xml'),
      'GetArticles',
    );
    expectConforms(error.result, types['ResponseBase']);
  });

  it.each(['Healthy', 'Degraded', 'Unhealthy'] as const)(
    'serializes GetHealth %s with every mandatory field',
    (status) => {
      const { namespace: ns, result } = resultOf(
        serializeHealth({
          status,
          version: '1',
          description: 'text',
          systemName: 'Auto Core Platform',
          systemVersion: '1.0.0',
        }),
        'GetHealth',
      );
      expect(ns).toBe(namespace);
      expectConforms(result, types['HealthResponse']);
      expect(result).not.toHaveProperty('StatusCode');
    },
  );

  it('serializes business results with ResponseBase first and every field present', () => {
    const { namespace: ns, result } = resultOf(
      serializeResult(
        'GetArticles',
        {
          statusCode: 'A40101',
          message: 'Not found.',
          displayMessage: 'a & <b>',
        },
        [serializeField('Extra', 'x')],
      ),
      'GetArticles',
    );
    expect(ns).toBe(namespace);
    expect(result['DisplayMessage']).toBe('a & <b>');
    expectConforms(
      {
        StatusCode: result['StatusCode'],
        Message: result['Message'],
        DisplayMessage: result['DisplayMessage'],
      },
      types['ResponseBase'],
    );
    expect(Object.keys(result)).toEqual([
      'StatusCode',
      'Message',
      'DisplayMessage',
      'Extra',
    ]);
  });

  it('writes a fault with the trace id and nothing else', () => {
    const xml = serializeFault('trace-1');
    expect(xml).toContain('<faultcode>soap:Server</faultcode>');
    expect(xml).toContain('trace-1');
    expect(xml).not.toMatch(/at \w+|stack|Error:/i);
  });
});
