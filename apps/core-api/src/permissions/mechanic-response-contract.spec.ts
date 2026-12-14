import { readFileSync } from 'node:fs';
import { ApiRootModule } from '../api-root.module.js';
import { UNGUARDED_PROTECTED_CONTROLLERS } from './guard-exemptions.js';
import { OPERATION_TABLE } from './operation-table.js';
import { listRegisteredRoutes } from './route-inventory.js';

type Schema = {
  $ref?: string;
  type?: string;
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  allOf?: Schema[];
  oneOf?: Schema[];
  anyOf?: Schema[];
};
type OpenApi = {
  paths: Record<
    string,
    Record<
      string,
      {
        responses?: Record<
          string,
          { content?: Record<string, { schema?: Schema }> }
        >;
      }
    >
  >;
  components: { schemas: Record<string, Schema> };
};

/** Customer, billing and commercial fields a mechanic response must never carry as a guaranteed field. */
const FORBIDDEN = new Set([
  'phone',
  'email',
  'address',
  'addressStreet',
  'addressZip',
  'addressCity',
  'addressCountry',
  'customerPhone',
  'customerEmail',
  'iban',
  'vat',
  'vatId',
  'dailyRateCents',
  'insuranceNote',
  'legalEntity',
  'signature',
]);

/** The caller's own account: their own e-mail is not customer data. */
const OWN_ACCOUNT_ROUTES = new Set(['AuthController.getMe']);

const openapi = JSON.parse(
  readFileSync(new URL('../../openapi/openapi.json', import.meta.url), 'utf8'),
) as OpenApi;

/** Property names that every response of the schema guarantees (required, nested, through $ref and arrays). */
function guaranteedProperties(
  schema: Schema | undefined,
  seen = new Set<string>(),
  prefix = '',
): string[] {
  if (!schema) return [];
  if (schema.$ref) {
    const name = schema.$ref.split('/').pop() ?? '';
    if (seen.has(name)) return [];
    return guaranteedProperties(
      openapi.components.schemas[name],
      new Set(seen).add(name),
      prefix,
    );
  }
  const nested = [...(schema.allOf ?? [])].flatMap((part) =>
    guaranteedProperties(part, seen, prefix),
  );
  const own = Object.entries(schema.properties ?? {}).flatMap(
    ([name, child]) =>
      (schema.required ?? []).includes(name)
        ? [
            `${prefix}${name}`,
            ...guaranteedProperties(child, seen, `${prefix}${name}.`),
          ]
        : [],
  );
  return [
    ...nested,
    ...own,
    ...guaranteedProperties(schema.items, seen, prefix),
  ];
}

describe('mechanic-accessible routes (AUT-2493)', () => {
  const mechanicRoutes = listRegisteredRoutes(ApiRootModule).filter(
    (route) => route.mechanicAccessible,
  );

  it('finds the mechanic-accessible routes', () => {
    expect(mechanicRoutes.length).toBeGreaterThan(10);
  });

  it('gives every mechanic-accessible route of a guard-exempt controller an operation-table entry that lists TECH', () => {
    const exempt = new Set<string>(UNGUARDED_PROTECTED_CONTROLLERS);
    const problems = mechanicRoutes.flatMap((route) => {
      if (!exempt.has(route.controller.name)) return [];
      const entry = (OPERATION_TABLE as Record<string, unknown>)[route.id];
      if (!entry)
        return [
          `${route.id}: guard-exempt and mechanic-accessible, but no operation-table entry`,
        ];
      const legacy = (entry as { legacy?: readonly string[] }).legacy;
      return legacy && !legacy.includes('TECH')
        ? [`${route.id}: mechanic-accessible but the matrix omits TECH`]
        : [];
    });
    expect(problems).toEqual([]);
  });

  it('declares no customer, billing or commercial field as guaranteed in a mechanic response', () => {
    const problems = mechanicRoutes.flatMap((route) => {
      if (OWN_ACCOUNT_ROUTES.has(route.id)) return [];
      const path = route.path.replace(/:(\w+)/g, '{$1}');
      const operation = openapi.paths[path]?.[route.method.toLowerCase()];
      const schemas = Object.values(operation?.responses ?? {}).flatMap(
        (response) =>
          Object.values(response.content ?? {}).map((media) => media.schema),
      );
      const leaked = schemas
        .flatMap((schema) => guaranteedProperties(schema))
        .filter((property) => FORBIDDEN.has(property.split('.').pop() ?? ''));
      return leaked.length
        ? [`${route.id}: ${[...new Set(leaked)].join(', ')}`]
        : [];
    });
    expect(problems).toEqual([]);
  });
});
