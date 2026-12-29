import { existsSync, readFileSync } from 'node:fs';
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

/** Customer, billing and commercial fields a mechanic response must never declare. */
const FORBIDDEN = new Set([
  'phone',
  'email',
  'address',
  'addressStreet',
  'addressZip',
  'addressCity',
  'addressCountry',
  'customerName',
  'customerPhone',
  'customerEmail',
  'iban',
  'vat',
  'vatId',
  'dailyRateCents',
  'dailyRateReason',
  'insuranceNote',
  'legalEntity',
  'signature',
]);

/**
 * Routes that declare a forbidden field as optional because the projection omits it without `customer.read`.
 * Each entry names the spec that proves a TECH call returns the response without the key.
 */
const PROJECTED_ROUTES: Record<string, string> = {
  'TyreStorageController.findOne': 'tyre-storage/tyre-set-customer-pii.spec.ts',
  'TyreStorageController.byVehicle':
    'tyre-storage/tyre-set-customer-pii.spec.ts',
  // inspect answers with findOne, which the same spec proves.
  'TyreStorageController.inspect': 'tyre-storage/tyre-set-customer-pii.spec.ts',
  'TyreStorageController.checkIn': 'tyre-storage/tyre-set-customer-pii.spec.ts',
  'TyreStorageController.checkOut':
    'tyre-storage/tyre-set-customer-pii.spec.ts',
  'TyreStorageController.move': 'tyre-storage/tyre-set-customer-pii.spec.ts',
  'TyreStorageController.binOccupancy':
    'tyre-storage/tyre-set-customer-pii.spec.ts',
  'TyreStorageController.prepareList':
    'tyre-storage/tyre-prepare-list.read.spec.ts',
};

/** The caller's own account: their own e-mail is not customer data. */
const OWN_ACCOUNT_ROUTES = new Set(['AuthController.getMe']);

const openapi = JSON.parse(
  readFileSync(new URL('../../openapi/openapi.json', import.meta.url), 'utf8'),
) as OpenApi;

/** Every property name the response schema declares, required or optional (nested, through $ref and arrays). */
function declaredProperties(
  schema: Schema | undefined,
  seen = new Set<string>(),
): string[] {
  if (!schema) return [];
  if (schema.$ref) {
    const name = schema.$ref.split('/').pop() ?? '';
    if (seen.has(name)) return [];
    return declaredProperties(
      openapi.components.schemas[name],
      new Set(seen).add(name),
    );
  }
  const composed = [
    ...(schema.allOf ?? []),
    ...(schema.oneOf ?? []),
    ...(schema.anyOf ?? []),
  ].flatMap((part) => declaredProperties(part, seen));
  const own = Object.entries(schema.properties ?? {}).flatMap(
    ([name, child]) => [name, ...declaredProperties(child, seen)],
  );
  return [...composed, ...own, ...declaredProperties(schema.items, seen)];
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

  it('allowlists only mechanic-accessible routes whose proving spec exists', () => {
    const ids = new Set(mechanicRoutes.map((route) => route.id));
    const problems = Object.entries(PROJECTED_ROUTES).flatMap(([id, spec]) => [
      ...(ids.has(id) ? [] : [`${id}: not a mechanic-accessible route`]),
      ...(existsSync(new URL(`../${spec}`, import.meta.url))
        ? []
        : [`${id}: proving spec ${spec} is missing`]),
    ]);
    expect(problems).toEqual([]);
  });

  it('declares no customer, billing or commercial field in a mechanic response unless a TECH runtime test proves the omission', () => {
    const problems = mechanicRoutes.flatMap((route) => {
      if (OWN_ACCOUNT_ROUTES.has(route.id) || route.id in PROJECTED_ROUTES)
        return [];
      const path = route.path.replace(/:(\w+)/g, '{$1}');
      const operation = openapi.paths[path]?.[route.method.toLowerCase()];
      const schemas = Object.values(operation?.responses ?? {}).flatMap(
        (response) =>
          Object.values(response.content ?? {}).map((media) => media.schema),
      );
      const leaked = schemas
        .flatMap((schema) => declaredProperties(schema))
        .filter((property) => FORBIDDEN.has(property.split('.').pop() ?? ''));
      return leaked.length
        ? [`${route.id}: ${[...new Set(leaked)].join(', ')}`]
        : [];
    });
    expect(problems).toEqual([]);
  });
});
