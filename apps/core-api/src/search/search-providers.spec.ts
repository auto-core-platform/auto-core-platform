import fs from 'node:fs';
import path from 'node:path';
import { transformInventoryListItem } from '../inventory/inventory-item.transform.js';
import { Prisma } from '@prisma/client';
import ts from 'typescript';
import { MAX_CUSTOM_FIELDS_PER_ENTITY } from '../custom-fields/custom-fields.constants.js';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import { FUZZY_CANDIDATE_LIMIT } from './fuzzy-match.js';
import {
  listReadRoles,
  SEARCH_READ_OPERATIONS,
  SEARCH_ROLE_EXEMPTIONS,
  customRoleMayRead,
} from './provider-read-roles.js';
import { createSearchProviders } from './search-providers.js';
import { parseSearchQuery } from './search-query.parser.js';
import {
  SEARCH_RESULT_TYPES,
  type SearchContext,
  type SearchProvider,
  type SearchResultType,
  type SiteScope,
} from './search.types.js';

type Call = { model: string; method: string; args: any };

/** Any Prisma method other than findMany (count, aggregate, groupBy, $queryRaw, ...) fails the test. */
function createPrismaMock(rowsByModel: Record<string, unknown[]> = {}) {
  const calls: Call[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_target, model: string) =>
        new Proxy(
          {},
          {
            get: (_t, method: string) => (args: unknown) => {
              calls.push({ model, method, args });
              if (method !== 'findMany') {
                throw new Error(`search path must not call ${model}.${method}`);
              }
              return Promise.resolve(rowsByModel[model] ?? []);
            },
          },
        ),
    },
  );
  return { prisma: prisma as never, calls };
}

function ctx(
  q: string,
  overrides: Partial<Omit<SearchContext, 'getSiteScope'>> & {
    siteScope?: SiteScope;
  } = {},
): SearchContext {
  const { siteScope, ...rest } = overrides;
  const scope = siteScope ?? {
    activeSiteId: 'site-a',
    siteIds: ['site-a', 'site-b'],
  };
  return {
    tenantId: 'tenant-a',
    role: 'ADMIN',
    authUser: { userId: 'uid-1', email: 'mech@example.test' },
    query: parseSearchQuery(q),
    limit: 5,
    lang: 'de',
    getSiteScope: () => Promise.resolve(scope),
    ...rest,
  };
}

function provider(
  providers: SearchProvider[],
  type: SearchResultType,
): SearchProvider {
  return providers.find((p) => p.type === type)!;
}
import { STOCK_SEARCH_VALUES_LIMIT } from '../vehicle-stock/vehicle-stock-search.js';

const NO_CUSTOM_FIELDS = { findMany: jest.fn().mockResolvedValue([]) };

const REPO_ROOT = fs.existsSync(path.resolve(process.cwd(), 'locales'))
  ? process.cwd()
  : path.resolve(process.cwd(), '../..');

type ProviderFixture = {
  model: string;
  q: string;
  row: Record<string, unknown>;
};

const APPOINTMENT_ROW = {
  id: 'app1',
  order_number: 'WO-2026-1',
  site_id: 'site-a',
  scheduled_start_at: new Date('2026-10-24T09:00:00.000Z'),
  customer: null,
  vehicle: { make: 'VW', model: 'Golf', plate: 'W 12345 A' },
};

const PROVIDER_FIXTURES: Record<SearchResultType, ProviderFixture> = {
  customer: {
    model: 'customer',
    q: 'Max Mustermann',
    row: {
      id: 'c1',
      first_name: 'Max',
      last_name: 'Mustermann',
      company_name: null,
      email: null,
      phone: null,
    },
  },
  vehicle: {
    model: 'vehicle',
    q: 'W 12345 A',
    row: {
      id: 'v1',
      make: 'VW',
      model: 'Golf',
      plate: 'W 12345 A',
      vin: null,
      site_id: null,
    },
  },
  stock_vehicle: {
    model: 'vehicle',
    q: 'W 12345 A',
    row: {
      id: 'sv1',
      make: 'VW',
      model: 'Golf',
      plate: 'W 12345 A',
      vin: null,
      site_id: 'site-a',
    },
  },
  tyre_set: {
    model: 'tyreSet',
    q: 'Winterräder T-1130QA',
    row: {
      id: 'ts1',
      label: 'Winterräder T-1130QA',
      status: 'IN_STORAGE',
      bin_label: 'A3',
      site_id: 'site-a',
      location: { code: 'R1' },
      customer: {
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
      },
    },
  },
  workshop_order: {
    model: 'workshopOrder',
    q: 'WO-2026-1',
    row: {
      id: 'wo1',
      order_number: 'WO-2026-1',
      site_id: 'site-a',
      customer: null,
      vehicle: { make: 'VW', model: 'Golf', plate: 'W 12345 A' },
    },
  },
  mechanic_task: {
    model: 'workshopTask',
    q: 'Ölservice',
    row: {
      id: 'task1',
      title: 'Ölservice',
      workshop_order: {
        order_number: 'WO-2026-1',
        site_id: 'site-a',
        vehicle: { make: 'VW', model: 'Golf', plate: 'W 12345 A' },
      },
    },
  },
  appointment: {
    model: 'workshopOrder',
    q: 'WO-2026-1',
    row: APPOINTMENT_ROW,
  },
  booking_request: {
    model: 'workshopBookingRequest',
    q: 'IL-4WD1',
    row: {
      id: 'br1',
      site_id: 'site-a',
      customer_name: 'Anna Alpin',
      plate: 'IL-4WD1',
      scheduled_start_at: new Date('2026-12-10T09:00:00.000Z'),
    },
  },
  estimate: {
    model: 'workshopEstimate',
    q: 'KV-2026-1',
    row: {
      id: 'est1',
      estimate_number: 'KV-2026-1',
      site_id: 'site-a',
      workshop_order_id: 'wo1',
      versions: [{ version: 3 }],
      workshop_order: {
        order_number: 'WO-2026-1',
        customer: null,
        vehicle: { plate: 'W 12345 A' },
      },
    },
  },
  sales_order: {
    model: 'salesOrder',
    q: 'SO-2026-1',
    row: {
      id: 'so1',
      order_number: 'SO-2026-1',
      site_id: 'site-a',
      customer: {
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
      },
      vehicle: null,
    },
  },
  vehicle_sale: {
    model: 'vehicleSale',
    q: 'VS-2026-1',
    row: {
      id: 'vs1',
      sale_number: 'VS-2026-1',
      site_id: 'site-a',
      customer: {
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
      },
      vehicle: { make: 'VW', model: 'Golf', plate: 'W 12345 A' },
    },
  },
  invoice: {
    model: 'invoice',
    q: 'RE-2026-1',
    row: {
      id: 'inv1',
      invoice_number: 'RE-2026-1',
      site_id: 'site-a',
      customer: {
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
      },
      vehicle: null,
    },
  },
  credit_note: {
    model: 'creditNote',
    q: 'GS-2026-1',
    row: {
      id: 'cn1',
      credit_number: 'GS-2026-1',
      site_id: 'site-a',
      original_invoice: {
        invoice_number: 'RE-2026-1',
        customer: {
          first_name: 'Max',
          last_name: 'Mustermann',
          company_name: null,
        },
      },
    },
  },
  legacy_open_item: {
    model: 'legacyDocument',
    q: 'RE-A-1001',
    row: {
      id: 'lo1',
      doc_no: 'RE-A-1001',
      currency: 'EUR',
      remaining_amount: new Prisma.Decimal('120.5'),
      customer: {
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
      },
    },
  },
  part: {
    model: 'catalogItem',
    q: 'brake pad',
    row: {
      id: 'p1',
      sku: 'BP-1',
      name: 'Brake pad',
      ean: null,
      oem_normalized: [],
    },
  },
  labor_operation: {
    model: 'laborOperation',
    q: 'AW-100',
    row: { id: 'lo1', code: 'AW-100', description: 'Oil service' },
  },
  vendor: {
    model: 'vendor',
    q: 'Bosch',
    row: {
      id: 'vnd1',
      name: 'Bosch GmbH',
      email: 'orders@bosch.example.test',
      account_number: '70001',
    },
  },
  purchase_order: {
    model: 'purchaseOrder',
    q: 'PO-2026-1',
    row: {
      id: 'po1',
      order_number: 'PO-2026-1',
      site_id: 'site-a',
      vendor: { name: 'Bosch GmbH' },
    },
  },
  purchase_invoice: {
    model: 'purchaseInvoice',
    q: 'ER-2026-1',
    row: {
      id: 'pi1',
      invoice_number: 'ER-2026-1',
      vendor_invoice_number: 'VND-991',
      vendor: { name: 'Bosch GmbH' },
    },
  },
  stock_transfer: {
    model: 'stockTransfer',
    q: 'TR-2026-0006',
    row: {
      id: 'st1',
      transfer_number: 'TR-2026-0006',
      status: 'REQUESTED',
      from_site_id: 'site-a',
      to_site_id: 'site-b',
      from_site: { name: 'Wien' },
      to_site: { name: 'Graz' },
    },
  },
  inventory_count: {
    model: 'inventoryCount',
    q: 'IV-2026-0002',
    row: {
      id: 'ic1',
      count_number: 'IV-2026-0002',
      status: 'COUNTING',
      site_id: 'site-a',
      site: { name: 'Wien' },
    },
  },
  vehicle_notice: {
    model: 'vehicleNotice',
    q: 'UIA-RC-77',
    row: {
      external_ref: 'UIA-RC-77',
      type: 'RECALL',
      title: 'Airbag',
    },
  },
  employee: {
    model: 'employee',
    q: 'Anna',
    row: { id: 'emp1', name: 'Anna Gruber', user: null },
  },
  user: {
    model: 'tenantMember',
    q: 'anna@example.test',
    row: {
      id: 'tm1',
      user: {
        email: 'anna@example.test',
        firstName: 'Anna',
        lastName: 'Gruber',
      },
    },
  },
  legal_entity: {
    model: 'legalEntity',
    q: 'Autohaus',
    row: {
      id: 'le1',
      name: 'Autohaus Wien GmbH',
      tax_number: 'ATU12345678',
      registration_number: 'FN 123456a',
    },
  },
  site: {
    model: 'site',
    q: 'Wien',
    row: {
      id: 'site1',
      name: 'Standort Wien',
      code: 'VIE',
      address_city: 'Wien',
    },
  },
};

function readFrontendSearchGroups(): Record<string, string> {
  const filePath = path.join(
    REPO_ROOT,
    'apps/core-web/src/components/global-search/global-search-types.ts',
  );
  const source = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const groups: Record<string, string> = {};

  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'SEARCH_TYPE_REGISTRY' &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (
          ts.isPropertyAssignment(prop) &&
          ts.isObjectLiteralExpression(prop.initializer)
        ) {
          const typeKey = prop.name.getText(sf).replace(/['"]/g, '');
          const labelProp = prop.initializer.properties.find(
            (p) =>
              ts.isPropertyAssignment(p) &&
              p.name.getText(sf).replace(/['"]/g, '') === 'labelKey',
          );
          if (
            labelProp &&
            ts.isPropertyAssignment(labelProp) &&
            ts.isStringLiteral(labelProp.initializer)
          ) {
            groups[typeKey] = labelProp.initializer.text;
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return groups;
}

function readAppRoutePatterns(): string[] {
  const filePath = path.join(
    REPO_ROOT,
    'apps/core-web/src/lib/app-route-paths.ts',
  );
  const source = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const routes: string[] = [];

  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      (node.name.text === 'APP_ROUTE_PATHS' ||
        node.name.text === 'MECHANIC_ROUTE_PATHS') &&
      node.initializer
    ) {
      const expr = ts.isAsExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer;
      if (ts.isObjectLiteralExpression(expr)) {
        for (const prop of expr.properties) {
          if (
            ts.isPropertyAssignment(prop) &&
            ts.isStringLiteral(prop.initializer)
          ) {
            routes.push(prop.initializer.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return routes;
}

function readLocaleSearchGroups(lang: 'de' | 'en'): Record<string, string> {
  const filePath = path.join(REPO_ROOT, 'locales', lang, 'nav.json');
  const json = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
    globalSearch?: { groups?: Record<string, string> };
  };
  return json.globalSearch?.groups ?? {};
}

function matchesAppRoute(href: string, routePatterns: string[]): boolean {
  const pathname = href.split('?')[0];
  const segments = pathname.split('/').filter(Boolean);
  return routePatterns.some((pattern) => {
    const patternSegments = pattern.split('/').filter(Boolean);
    if (patternSegments.length !== segments.length) return false;
    return patternSegments.every(
      (seg, idx) => seg.startsWith(':') || seg === segments[idx],
    );
  });
}

function validateProviderRegistryEntry(
  entry: { type: string; allowedRoles: readonly string[]; sampleHref: string },
  frontendGroups: Record<string, string>,
  deGroups: Record<string, string>,
  enGroups: Record<string, string>,
  routePatterns: string[],
): void {
  if (entry.allowedRoles.length === 0) {
    throw new Error(`Search provider "${entry.type}" has empty allowedRoles`);
  }
  const labelKey = frontendGroups[entry.type];
  if (!labelKey) {
    throw new Error(
      `Search provider "${entry.type}" has no entry in frontend SEARCH_TYPE_REGISTRY`,
    );
  }
  const groupKey = labelKey.replace(/^nav:globalSearch\.groups\./, '');
  if (!deGroups[groupKey] || !enGroups[groupKey]) {
    throw new Error(
      `Search provider "${entry.type}" is missing de/en nav.json label for "${labelKey}"`,
    );
  }
  if (!matchesAppRoute(entry.sampleHref, routePatterns)) {
    throw new Error(
      `Search provider "${entry.type}" href "${entry.sampleHref}" does not match any APP_ROUTE_PATHS record route`,
    );
  }
}

/** The similarity candidate query: tenant-scoped `OR` of fragment `contains` conditions (single or AND-ed). */
function isFragmentCandidateWhere(where: any): boolean {
  const isContains = (condition: any): boolean =>
    Object.values(condition ?? {}).every(
      (filter: any) => filter?.contains && filter?.mode === 'insensitive',
    );
  return (
    Array.isArray(where?.OR) &&
    where.OR.every((condition: any) =>
      condition.AND ? condition.AND.every(isContains) : isContains(condition),
    )
  );
}

function assertProviderQueryContract(
  p: SearchProvider,
  calls: Call[],
  tenantId: string,
  limit: number,
): void {
  if (p.allowedRoles.length === 0) {
    throw new Error(`Search provider "${p.type}" has empty allowedRoles`);
  }
  if (calls.length === 0) {
    throw new Error(`Search provider "${p.type}" issued no Prisma calls`);
  }
  for (const call of calls) {
    if (call.method !== 'findMany') {
      throw new Error(
        `Search provider "${p.type}" used disallowed Prisma method ${call.method}`,
      );
    }
    if (call.args?.where?.tenant_id !== tenantId) {
      throw new Error(
        `Search provider "${p.type}" omitted tenant_id=${tenantId} in where clause`,
      );
    }
    // AUT-3296: the purchase order search matches flat projections of the caller's sites in memory (words across
    // order, lines, receipts and job), so it cannot cut in the database. Tenant and select still apply.
    const wholeSetProjection = p.type === 'purchase_order';
    // AUT-1248: the similarity candidate query reads a bounded window, ranked and cut to the limit in memory.
    // AUT-2191: the searchable custom-field definition lookup is bounded by the per-entity field cap.
    if (
      !wholeSetProjection &&
      call.args?.take !== limit &&
      !(
        call.model === 'customFieldDefinition' &&
        call.args?.take === MAX_CUSTOM_FIELDS_PER_ENTITY
      ) &&
      // AUT-3591: the accent comparison of the stock search reads the distinct make/model/colour values.
      !(
        call.model === 'vehicle' &&
        call.args?.take === STOCK_SEARCH_VALUES_LIMIT
      ) &&
      !(
        call.args?.take === FUZZY_CANDIDATE_LIMIT &&
        isFragmentCandidateWhere(call.args?.where)
      )
    ) {
      throw new Error(
        `Search provider "${p.type}" must set take=${limit}, got ${String(call.args?.take)}`,
      );
    }
    if (!call.args?.select || call.args?.include !== undefined) {
      throw new Error(
        `Search provider "${p.type}" must use select without include`,
      );
    }
  }
}

const SENSITIVE_COLUMN_RE =
  /^(iban|bic|.*_encrypted|.*secret.*|password|password_hash|.*token.*|birth_date|date_of_birth|tax_id)$/i;

function findSensitiveColumnUsages(
  fileName: string,
  sourceText: string,
): string[] {
  const sf = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const hits: string[] = [];

  function checkName(raw: string) {
    const clean = raw.replace(/['"]/g, '');
    if (SENSITIVE_COLUMN_RE.test(clean)) {
      hits.push(`${path.basename(fileName)}:${clean}`);
    }
  }

  function visit(node: ts.Node) {
    if (ts.isPropertyAssignment(node)) {
      checkName(node.name.getText(sf));
    } else if (ts.isShorthandPropertyAssignment(node)) {
      checkName(node.name.text);
    } else if (ts.isPropertyAccessExpression(node)) {
      checkName(node.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return hits;
}

describe('createSearchProviders (registry guards)', () => {
  const { prisma } = createPrismaMock();
  const providers = createSearchProviders(prisma);
  const frontendGroups = readFrontendSearchGroups();
  const deGroups = readLocaleSearchGroups('de');
  const enGroups = readLocaleSearchGroups('en');
  const routePatterns = readAppRoutePatterns();

  it('registers every SEARCH_RESULT_TYPES entry once without duplicates', () => {
    const types = providers.map((p) => p.type);
    expect(new Set(types).size).toBe(types.length);
    expect(types).toEqual([...SEARCH_RESULT_TYPES]);
  });

  it('has a frontend group, de/en i18n key, non-empty allowedRoles and valid record route for every registered provider', async () => {
    for (const p of providers) {
      const fixture = PROVIDER_FIXTURES[p.type];
      expect(fixture).toBeDefined();
      const { prisma: rowPrisma } = createPrismaMock({
        [fixture.model]: [fixture.row],
      });
      const hits = await provider(
        createSearchProviders(rowPrisma),
        p.type,
      ).search(ctx(fixture.q));
      expect(hits.length).toBeGreaterThan(0);

      validateProviderRegistryEntry(
        {
          type: p.type,
          allowedRoles: p.allowedRoles,
          sampleHref: hits[0].href,
        },
        frontendGroups,
        deGroups,
        enGroups,
        routePatterns,
      );
    }
  });

  it('fails naming the type when a fixture provider lacks a frontend group, record route, or de/en key', () => {
    expect(() =>
      validateProviderRegistryEntry(
        {
          type: 'missing_group_fixture',
          allowedRoles: ['ADMIN'],
          sampleHref: '/customers/c1',
        },
        frontendGroups,
        deGroups,
        enGroups,
        routePatterns,
      ),
    ).toThrow(/missing_group_fixture/);

    expect(() =>
      validateProviderRegistryEntry(
        {
          type: 'missing_route_fixture',
          allowedRoles: ['ADMIN'],
          sampleHref: '/non-existent-record-route/x1',
        },
        {
          ...frontendGroups,
          missing_route_fixture: 'nav:globalSearch.groups.customer',
        },
        deGroups,
        enGroups,
        routePatterns,
      ),
    ).toThrow(/missing_route_fixture/);

    expect(() =>
      validateProviderRegistryEntry(
        {
          type: 'missing_i18n_fixture',
          allowedRoles: ['ADMIN'],
          sampleHref: '/customers/c1',
        },
        {
          ...frontendGroups,
          missing_i18n_fixture: 'nav:globalSearch.groups.nonExistentKey',
        },
        deGroups,
        enGroups,
        routePatterns,
      ),
    ).toThrow(/missing_i18n_fixture/);
  });

  it('enforces findMany, tenant_id from context, take: limit, select-only and id tie-breaker for every registered provider', async () => {
    for (const p of providers) {
      const fixture = PROVIDER_FIXTURES[p.type];
      const { prisma: mockPrismaA, calls: callsA } = createPrismaMock();
      await provider(createSearchProviders(mockPrismaA), p.type).search(
        ctx(fixture.q),
      );
      assertProviderQueryContract(p, callsA, 'tenant-a', 5);
      for (const call of callsA.filter(
        (c) => c.model !== 'customFieldDefinition',
      )) {
        // AUT-3296: only the order query of the purchase order search is ordered; lines etc. are joined by id.
        if (p.type === 'purchase_order' && call.model !== fixture.model) {
          continue;
        }
        expect(call.model).toBe(fixture.model);
        expect(call.args.orderBy.at(-1)).toEqual({ id: 'asc' });
      }

      const { prisma: mockPrismaB, calls: callsB } = createPrismaMock();
      await provider(createSearchProviders(mockPrismaB), p.type).search(
        ctx(fixture.q, { tenantId: 'tenant-b' }),
      );
      assertProviderQueryContract(p, callsB, 'tenant-b', 5);
    }
  });

  it('fails when a fixture provider skips tenant_id or has empty allowedRoles', () => {
    const noTenantProvider: SearchProvider = {
      type: 'customer',
      allowedRoles: ['ADMIN'],
      search: async () => [],
    };
    const noTenantCalls: Call[] = [
      {
        model: 'customer',
        method: 'findMany',
        args: {
          where: { last_name: { contains: 'Max' } },
          select: { id: true },
          take: 5,
        },
      },
    ];
    expect(() =>
      assertProviderQueryContract(
        noTenantProvider,
        noTenantCalls,
        'tenant-a',
        5,
      ),
    ).toThrow(/tenant_id/);

    const emptyRolesProvider: SearchProvider = {
      type: 'customer',
      allowedRoles: [],
      search: async () => [],
    };
    expect(() =>
      assertProviderQueryContract(
        emptyRolesProvider,
        noTenantCalls,
        'tenant-a',
        5,
      ),
    ).toThrow(/allowedRoles/);
  });

  it('never touches denylisted sensitive or encrypted columns in any provider', () => {
    const providersDir = path.join(
      REPO_ROOT,
      'apps/core-api/src/search/providers',
    );
    const files = fs
      .readdirSync(providersDir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .map((f) => path.join(providersDir, f));
    // Providers that live next to their domain code.
    files.push(
      path.join(
        REPO_ROOT,
        'apps/core-api/src/legacy-document/legacy-open-item-search.provider.ts',
      ),
    );
    const allHits = files.flatMap((fullPath) => {
      return findSensitiveColumnUsages(
        fullPath,
        fs.readFileSync(fullPath, 'utf8'),
      );
    });
    expect(allHits).toEqual([]);
  });

  it('detects denylisted sensitive columns in a negative fixture provider', () => {
    const badProviderSource = `
      const SELECT = { id: true, iban: true, ssn_encrypted: true, api_secret: true };
      const where = { bic: { equals: 'RZKTAT2K' }, password: 'x', reset_token: 'y' };
    `;
    const hits = findSensitiveColumnUsages(
      'bad-provider.ts',
      badProviderSource,
    );
    expect(hits).toEqual([
      'bad-provider.ts:iban',
      'bad-provider.ts:ssn_encrypted',
      'bad-provider.ts:api_secret',
      'bad-provider.ts:bic',
      'bad-provider.ts:password',
      'bad-provider.ts:reset_token',
    ]);
  });
});

describe('estimate provider (AUT-2451)', () => {
  const { row } = PROVIDER_FIXTURES.estimate;
  async function run(versions: { version: number }[]) {
    const findMany = jest.fn().mockResolvedValue([{ ...row, versions }]);
    const providers = createSearchProviders({
      workshopEstimate: { findMany },
    } as never);
    const hits = await provider(providers, 'estimate').search(ctx('KV-2026-1'));
    return { hits, findMany };
  }

  it.each([
    [[{ version: 3 }], '/workshop/orders/wo1#estimate-version-3'],
    [[], '/workshop/orders/wo1'],
  ])(
    'deep-links to the latest estimate version card of the work order (versions %j)',
    async (versions, href) => {
      const { hits, findMany } = await run(versions);
      expect(hits[0]).toMatchObject({ type: 'estimate', id: 'est1', href });
      const { select } = findMany.mock.calls[0][0];
      expect(select.versions.where).toEqual({ is_latest: true });
    },
  );

  it('keeps role and site filtering: no TECH, only authorized sites, tenant scoped', async () => {
    const providers = createSearchProviders({} as never);
    expect(provider(providers, 'estimate').allowedRoles).toEqual([
      'OWNER',
      'ADMIN',
      'SALES',
      'ACCOUNTING',
    ]);
    const { findMany } = await run([{ version: 1 }]);
    const { where } = findMany.mock.calls[0][0];
    expect(where.tenant_id).toBe('tenant-a');
  });
});

describe('result mapping and ranking', () => {
  it('scores exact above prefix above contains and de-duplicates', async () => {
    const row = {
      id: 'c1',
      first_name: 'Max',
      last_name: 'Muster',
      company_name: null,
      email: null,
      phone: null,
    };
    const other = { ...row, id: 'c2' };
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([row]) // exact
      .mockResolvedValueOnce([row, other]) // prefix
      .mockResolvedValueOnce([row, other]) // contains
      .mockResolvedValue([]); // fuzzy and phonetic lookups
    const results = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Max'));
    expect(results.map((r) => [r.id, r.score])).toEqual([
      ['c1', 1],
      ['c2', 0.8],
    ]);
    expect(results[0]).toMatchObject({
      type: 'customer',
      title: 'Max Muster',
      href: '/customers/c1',
    });
  });
});

describe('customer provider phonetic search (AUT-1250)', () => {
  const mayer = {
    id: 'c-mayer',
    first_name: 'Hans',
    last_name: 'Mayer',
    company_name: null,
    email: null,
    phone: null,
  };

  it('finds Mayer for "Meier" by phonetic code, tenant-scoped, as a "Meinten Sie" hit', async () => {
    const findMany = jest
      .fn()
      .mockImplementation((args) =>
        Promise.resolve(
          args.where.AND?.some(
            (c: { phonetic_codes?: unknown }) => c.phonetic_codes,
          )
            ? [mayer]
            : [],
        ),
      );
    const results = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Meier'));
    expect(results).toEqual([
      expect.objectContaining({
        id: 'c-mayer',
        title: 'Hans Mayer',
        fuzzy: true,
      }),
    ]);
    const phoneticCall = findMany.mock.calls
      .map(([args]) => args)
      .find((args) =>
        args.where.AND?.some((c: object) => 'phonetic_codes' in c),
      );
    expect(phoneticCall.where).toEqual({
      tenant_id: expect.any(String),
      is_walk_in: false,
      AND: [{ phonetic_codes: { has: '67' } }],
    });
  });

  it('returns nothing when no row shares the code', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const results = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Meier'));
    expect(results).toEqual([]);
  });

  it('matches ß/ö-spelled names through the folded search key in the contains tier', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Groessmann'));
    const foldedTerm = expect.objectContaining({
      OR: expect.arrayContaining([{ search_key: { contains: 'grossmann' } }]),
    });
    expect(findMany.mock.calls.map(([args]) => args.where)).toContainEqual(
      expect.objectContaining({ AND: [foldedTerm] }),
    );
  });
});

describe.each([
  ['vendor', { is_active: true }],
  ['employee', {}],
] as const)('%s provider phonetic search (AUT-1250)', (type, extraWhere) => {
  it('finds "Mayer" for "Meier" by phonetic code, tenant-scoped and behind exact hits', async () => {
    const hit = {
      id: `${type}-1`,
      name: 'Hans Mayer',
      email: null,
      user: null,
    };
    const findMany = jest
      .fn()
      .mockImplementation((args) =>
        Promise.resolve(
          args.where.is_active !== false &&
            args.where.AND?.some((c: object) => 'phonetic_codes' in c)
            ? [hit]
            : [],
        ),
      );
    const results = await provider(
      createSearchProviders({ [type]: { findMany } } as never),
      type,
    ).search(ctx('Meier'));
    expect(results).toEqual([
      expect.objectContaining({ id: `${type}-1`, fuzzy: true }),
    ]);
    expect(findMany.mock.calls.map(([args]) => args.where)).toContainEqual({
      tenant_id: 'tenant-a',
      ...extraWhere,
      AND: [{ phonetic_codes: { has: '67' } }],
    });
  });
});

describe('customer provider and the TECH restriction', () => {
  it('selects no email or phone for TECH and returns name only', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'c1',
        first_name: 'Max',
        last_name: 'Muster',
        company_name: null,
      },
    ]);
    const results = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Muster', { role: 'TECH' }));
    for (const [args] of findMany.mock.calls) {
      expect(args.select).toEqual({
        id: true,
        first_name: true,
        last_name: true,
        company_name: true,
      });
    }
    expect(results[0].subtitle).toBeNull();
    expect(JSON.stringify(results)).not.toMatch(/email|phone/i);
  });

  it.each(['max@example.com', '+43 664 1234567'])(
    'does not let TECH probe contact data with %s',
    async (q) => {
      const findMany = jest.fn().mockResolvedValue([]);
      await provider(
        createSearchProviders({
          customer: { findMany },
          customFieldDefinition: NO_CUSTOM_FIELDS,
        } as never),
        'customer',
      ).search(ctx(q, { role: 'TECH' }));
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('shows email or phone as subtitle for non-TECH roles', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'c1',
        first_name: 'Max',
        last_name: 'Muster',
        company_name: null,
        email: 'max@example.com',
        phone: null,
      },
    ]);
    const [result] = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('max@example.com'));
    expect(result.subtitle).toBe('max@example.com');
  });

  it('shows the vendor phone in the subtitle (AUT-1830)', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'v1',
        name: 'Bosch Parts Direct',
        email: 'a@bosch.example',
        account_number: 'K1',
        phone: '+43 1 234',
      },
    ]);
    const [result] = await provider(
      createSearchProviders({ vendor: { findMany } } as never),
      'vendor',
    ).search(ctx('Bosch'));
    expect(result.subtitle).toBe('K1 · +43 1 234 · a@bosch.example');
  });

  it('looks an email up exact and as prefix, never as contains', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('max@exa'));
    expect(findMany.mock.calls.map(([a]) => a.where.email)).toEqual([
      { equals: 'max@exa', mode: 'insensitive' },
      { startsWith: 'max@exa', mode: 'insensitive' },
    ]);
  });

  it('finds a vendor by part of its e-mail domain from 4 chars (AUT-1848)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ vendor: { findMany } } as never),
      'vendor',
    ).search(ctx('bosch-parts'));
    const emailFilters = findMany.mock.calls.flatMap(([a]) =>
      (a.where.OR ?? []).map((c: { email?: unknown }) => c.email),
    );
    expect(emailFilters).toContainEqual({
      contains: 'bosch-parts',
      mode: 'insensitive',
    });
    for (const [{ where }] of findMany.mock.calls) {
      expect(where.tenant_id).toBeDefined();
    }
  });

  it('does not search the vendor e-mail as contains below 4 chars (AUT-1848)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ vendor: { findMany } } as never),
      'vendor',
    ).search(ctx('bos'));
    const emailFilters = findMany.mock.calls.flatMap(([a]) =>
      (a.where.OR ?? []).map((c: { email?: unknown }) => c.email),
    );
    expect(emailFilters).not.toContainEqual(
      expect.objectContaining({ contains: 'bos' }),
    );
  });

  const vendorRows = (rows: { id: string; is_active: boolean }[]) =>
    jest
      .fn()
      .mockImplementation((args) =>
        Promise.resolve(
          rows
            .filter((row) => row.is_active === args.where.is_active)
            .map((row) => ({ ...row, name: `Bosch ${row.id}`, email: null })),
        ),
      );

  const searchVendors = (findMany: jest.Mock, lang: 'de' | 'en' = 'de') =>
    provider(
      createSearchProviders({ vendor: { findMany } } as never),
      'vendor',
    ).search(ctx('Bosch', { lang, limit: 3 }));

  it('lists a deactivated vendor after the active hits and marks it (AUT-3716)', async () => {
    const rows = [
      { id: 'old', is_active: false },
      { id: 'new', is_active: true },
    ];
    const [active, inactive] = await searchVendors(vendorRows(rows));
    expect(active).toMatchObject({ id: 'new', subtitle: null });
    expect(active).not.toHaveProperty('inactive');
    expect(inactive).toMatchObject({
      id: 'old',
      inactive: true,
      subtitle: 'Inaktiv',
    });
    const [, english] = await searchVendors(vendorRows(rows), 'en');
    expect(english.subtitle).toBe('Inactive');
  });

  it('keeps one slot for a deactivated vendor when active hits fill the limit (AUT-3716)', async () => {
    const results = await searchVendors(
      vendorRows([
        { id: 'a', is_active: true },
        { id: 'b', is_active: true },
        { id: 'c', is_active: true },
        { id: 'x', is_active: false },
        { id: 'y', is_active: false },
      ]),
    );
    expect(results.map((hit) => hit.id)).toEqual(['a', 'b', 'x']);
  });

  it('also searches names for plate-shaped input such as A1', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('A1'));
    expect(findMany.mock.calls[0][0].where.AND).toHaveLength(1);
  });

  it('matches every name word in any order', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('mustermann max'));
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(2);
  });

  it('matches phone input on phone_digits, exact and prefix only', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('+43 664 1234567'));
    const phoneDigitFilters = findMany.mock.calls.map(([{ where }]) =>
      where.OR?.find((c: { OR?: unknown }) => c.OR),
    );
    expect(phoneDigitFilters).toEqual([
      {
        OR: [
          { phone_digits: { equals: '06641234567' } },
          { further_phone_digits: { contains: ' 06641234567 ' } },
        ],
      },
      {
        OR: [
          { phone_digits: { startsWith: '06641234567' } },
          { further_phone_digits: { contains: ' 06641234567' } },
        ],
      },
      undefined,
    ]);
  });

  it.each(['+43 664 1234567', '0664/1234567', '0664-123 45 67', '06641234567'])(
    'normalises full phone search %p to the same phone_digits key',
    async (q) => {
      const findMany = jest.fn().mockResolvedValue([]);
      await provider(
        createSearchProviders({
          customer: { findMany },
          customFieldDefinition: NO_CUSTOM_FIELDS,
        } as never),
        'customer',
      ).search(ctx(q));
      const exactWhere = findMany.mock.calls[0][0].where;
      expect(exactWhere.OR).toContainEqual({
        OR: [
          { phone_digits: { equals: '06641234567' } },
          { further_phone_digits: { contains: ' 06641234567 ' } },
        ],
      });
    },
  );

  it('matches a typed phone prefix on phone_digits', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('0664 12'));
    const prefixWhere = findMany.mock.calls[1][0].where;
    expect(prefixWhere.OR).toContainEqual({
      OR: [
        { phone_digits: { startsWith: '066412' } },
        { further_phone_digits: { contains: ' 066412' } },
      ],
    });
  });
});

describe('vehicle providers and the shared plate normaliser', () => {
  it('AUT-2191: scopes the definition lookup to tenant, VEHICLE and searchable fields and matches their values', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const definitionFindMany = jest.fn().mockResolvedValue([
      {
        key: 'schluessel',
        type: 'TEXT',
        options: null,
        archived: false,
        searchable: true,
      },
    ]);
    await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: { findMany: definitionFindMany },
      } as never),
      'vehicle',
    ).search(ctx('Brett 17'));
    expect(definitionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-a',
          entity: 'VEHICLE',
          searchable: true,
          tenant: { custom_fields_enabled: true },
        }),
      }),
    );
    const containsWhere = findMany.mock.calls
      .map(([args]) => args.where)
      .find((where) => JSON.stringify(where).includes('custom_fields'));
    expect(containsWhere).toMatchObject({ tenant_id: 'tenant-a' });
    expect(containsWhere.OR).toContainEqual({
      custom_fields: {
        path: ['schluessel'],
        string_contains: 'Brett 17',
        mode: 'insensitive',
      },
    });
  });

  it('AUT-2191: adds no custom field clause when no field is searchable', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx('Brett 17'));
    expect(
      findMany.mock.calls.some(([args]) =>
        JSON.stringify(args.where).includes('custom_fields'),
      ),
    ).toBe(false);
  });

  it('ranks a plate typed with separators by exact and prefix on plate_normalized and adds the list search', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx('w-12345.a'));
    const plateFilters = findMany.mock.calls
      .slice(0, 2)
      .map(([{ where }]) =>
        where.OR.filter(
          (c: any) => c.plate_normalized || c.plate_after_district,
        ),
      );
    expect(plateFilters).toEqual([
      [
        { plate_normalized: { equals: 'W12345A' } },
        { plate_after_district: { equals: 'W12345A' } },
      ],
      [
        { plate_normalized: { startsWith: 'W12345A' } },
        { plate_after_district: { startsWith: 'W12345A' } },
      ],
    ]);
    for (const [{ where }] of findMany.mock.calls.slice(0, 2)) {
      expect(JSON.stringify(where)).not.toContain('"plate":');
    }
    // AUT-3640: the contains tier finds what the vehicle list finds, so Strg+K and the list agree.
    expect(JSON.stringify(findMany.mock.calls[2][0].where)).toContain(
      '"plate_search_key":{"contains":"w12345a"}',
    );
  });

  it('AUT-2491: matches the part after the district code as exact and prefix, never contains', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx('qa24'));
    const afterDistrict = findMany.mock.calls
      .slice(0, 3)
      .map(([{ where }]) =>
        where.OR.filter((c: any) => c.plate_after_district),
      );
    expect(afterDistrict).toEqual([
      [{ plate_after_district: { equals: 'QA24' } }],
      [{ plate_after_district: { startsWith: 'QA24' } }],
      [],
    ]);
  });

  it('matches a VIN fragment of 6+ characters as prefix and suffix', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx('zzz1kzaw123456'));
    const vinFilters = findMany.mock.calls
      .slice(0, 2)
      .map(([{ where }]) => where.OR.find((c: any) => c.vin).vin);
    expect(vinFilters).toEqual([
      { equals: 'ZZZ1KZAW123456', mode: 'insensitive' },
      { startsWith: 'ZZZ1KZAW123456', mode: 'insensitive' },
    ]);
    const containsWhere = JSON.stringify(findMany.mock.calls[2][0].where);
    expect(containsWhere).toContain(
      '"vin_search_key":{"contains":"ZZZ1KZAW123456"}',
    );
  });

  it('does not search the VIN for fragments shorter than 3 characters (AUT-3640)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx('mb'));
    for (const [{ where }] of findMany.mock.calls) {
      expect(JSON.stringify(where)).not.toContain('"vin"');
    }
  });

  it('also searches make and model for plate-shaped input such as X5', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx('X5'));
    const { where } = findMany.mock.calls[0][0];
    expect(where.OR).toContainEqual({
      AND: [
        {
          OR: [
            { make: { equals: 'X5', mode: 'insensitive' } },
            { model: { equals: 'X5', mode: 'insensitive' } },
          ],
        },
      ],
    });
  });

  it('keeps customer vehicles apart from dealer stock', async () => {
    const vehicleFind = jest.fn().mockResolvedValue([]);
    const stockFind = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        vehicle: { findMany: vehicleFind },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx('golf'));
    await provider(
      createSearchProviders({ vehicle: { findMany: stockFind } } as never),
      'stock_vehicle',
    ).search(ctx('golf'));
    const vehicleWhere = vehicleFind.mock.calls[0][0].where;
    const stockWhere = stockFind.mock.calls[0][0].where;
    expect(vehicleWhere.inventory_role).toBe('CUSTOMER');
    expect(stockWhere.inventory_role).toEqual({ in: ['USED', 'NEW', 'DEMO'] });
    expect(stockWhere.stock_status).toEqual({ not: null });
    expect(stockWhere.site_id).toBe('site-a');
  });

  it('returns no dealer stock without an authorized active site', async () => {
    const findMany = jest.fn();
    const providers = createSearchProviders({
      vehicle: { findMany },
      customFieldDefinition: NO_CUSTOM_FIELDS,
    } as never);
    const noActive = ctx('golf', {
      siteScope: { activeSiteId: null, siteIds: ['site-a'] },
    });
    const foreignActive = ctx('golf', {
      siteScope: { activeSiteId: 'site-x', siteIds: ['site-a'] },
    });
    await expect(
      provider(providers, 'stock_vehicle').search(noActive),
    ).resolves.toEqual([]);
    await expect(
      provider(providers, 'stock_vehicle').search(foreignActive),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('site-aware providers', () => {
  it.each([
    ['workshop_order', 'workshopOrder', 'WO-2026-1'],
    ['invoice', 'invoice', 'RE-2026-1'],
    ['estimate', 'workshopEstimate', 'KV-2026-1'],
  ] as const)(
    '%s queries the active site and the other authorized sites separately, never an unlisted site',
    async (type, model, q) => {
      const findMany = jest.fn().mockResolvedValue([]);
      await provider(
        createSearchProviders({ [model]: { findMany } } as never),
        type,
      ).search(ctx(q));
      const siteFilters = findMany.mock.calls.map(([a]) => a.where.site_id.in);
      expect(new Set(siteFilters.map((s: string[]) => s.join()))).toEqual(
        new Set(['site-a', 'site-b']),
      );
      expect(siteFilters.flat()).not.toContain('site-x');
    },
  );

  it('returns siteId on hits and active-site hits first', async () => {
    const row = (id: string, site_id: string) => ({
      id,
      order_number: `WO-${id}`,
      site_id,
      customer: null,
      vehicle: { make: 'VW', model: 'Golf', plate: 'W1A' },
    });
    const findMany = jest.fn(({ where }: any) =>
      Promise.resolve(
        where.site_id.in[0] === 'site-a'
          ? [row('a', 'site-a')]
          : [row('b', 'site-b')],
      ),
    );
    const results = await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'workshop_order',
    ).search(ctx('WO-2026-1'));
    expect(results.map((r) => [r.id, r.siteId])).toEqual([
      ['a', 'site-a'],
      ['b', 'site-b'],
    ]);
  });

  it('queries nothing without authorized sites', async () => {
    const findMany = jest.fn();
    const results = await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'workshop_order',
    ).search(
      ctx('WO-2026-1', { siteScope: { activeSiteId: null, siteIds: [] } }),
    );
    expect(results).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('workshop order provider and the TECH restriction', () => {
  it.each(['max@example.com', '+43 664 1234567'])(
    'does not let TECH probe customer contact data through orders with %s',
    async (q) => {
      const findMany = jest.fn().mockResolvedValue([]);
      await provider(
        createSearchProviders({ workshopOrder: { findMany } } as never),
        'workshop_order',
      ).search(ctx(q, { role: 'TECH' }));
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('still lets non-TECH roles find orders by customer email', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'workshop_order',
    ).search(ctx('max@example.com'));
    expect(findMany).toHaveBeenCalled();
  });

  it('scopes the nested customer and vehicle filters to the tenant', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'workshop_order',
    ).search(ctx('Max'));
    const { where } = findMany.mock.calls[0][0];
    for (const clause of where.OR) {
      // Fields of the order itself are covered by the top-level tenant_id.
      if (clause.order_number || clause.key_tag) continue;
      const nested = clause.customer ?? clause.vehicle;
      expect(nested.tenant_id).toBe('tenant-a');
    }
  });

  it('WHEN a key tag is typed THEN orders are found by it (AUT-4041)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'workshop_order',
    ).search(ctx('Haken 12'));
    expect(findMany.mock.calls[0][0].where.OR).toContainEqual({
      key_tag: { equals: 'Haken 12', mode: 'insensitive' },
    });
  });

  it('WHEN office types "WO" THEN orders starting with WO- match (AUT-2610)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'workshop_order',
    ).search(ctx('WO'));
    expect(findMany.mock.calls[0][0].where.OR).toContainEqual({
      order_number: { startsWith: 'WO-', mode: 'insensitive' },
    });
  });
});

describe('invoice and part providers', () => {
  it('WHEN "groesser" is typed THEN folded part names follow the literal hits inside the tenant (AUT-3131)', async () => {
    const part = (id: string, name: string) => ({
      id,
      sku: id,
      name,
      ean: null,
      oem_normalized: [],
    });
    const findMany = jest.fn(async ({ where }) => {
      if (JSON.stringify(where).includes('search_key')) {
        return [part('p-2', 'größer'), part('p-1', 'groesser')];
      }
      return JSON.stringify(where).includes('"equals":"groesser"')
        ? [part('p-1', 'groesser')]
        : [];
    });

    const results = await provider(
      createSearchProviders({
        catalogItem: { findMany },
        inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseOrderItem: { findMany: jest.fn().mockResolvedValue([]) },
        stockTransferLine: { findMany: jest.fn().mockResolvedValue([]) },
      } as never),
      'part',
    ).search(ctx('groesser'));

    expect(results.map(({ id, score }) => [id, score])).toEqual([
      ['p-1', 1],
      ['p-2', 0.45],
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-a',
          AND: [
            { search_key: { contains: 'grosser' } },
            // Deactivated parts without stock stay out of the search (AUT-3143).
            {
              OR: [
                { deactivated_at: null },
                {
                  stocks: {
                    some: {
                      tenant_id: 'tenant-a',
                      quantity_on_hand: { gt: 0 },
                    },
                  },
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it('WHEN office types "RE" THEN invoice and draft numbers starting with RE- match (AUT-2610)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ invoice: { findMany } } as never),
      'invoice',
    ).search(
      ctx('RE', { siteScope: { activeSiteId: 'site-a', siteIds: ['site-a'] } }),
    );
    const or = findMany.mock.calls[0][0].where.AND[0].OR;
    expect(or).toContainEqual({
      invoice_number: { startsWith: 'RE-', mode: 'insensitive' },
    });
    expect(or).toContainEqual({
      draft_number: { startsWith: 'RE-', mode: 'insensitive' },
    });
  });

  it('matches partial invoice numbers and draft numbers without excluding drafts', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ invoice: { findMany } } as never),
      'invoice',
    ).search(
      ctx('2026-0012', {
        siteScope: { activeSiteId: 'site-a', siteIds: ['site-a'] },
      }),
    );
    const where = findMany.mock.calls[0][0].where;
    expect(where.tenant_id).toBe('tenant-a');
    const or = where.AND[0].OR;
    expect(or).toContainEqual({
      invoice_number: { equals: '2026-0012', mode: 'insensitive' },
    });
    expect(or).toContainEqual({
      draft_number: { equals: '2026-0012', mode: 'insensitive' },
    });
    expect(JSON.stringify(where)).not.toContain('"not":null');
  });

  it('finds invoices by plate via the invoice or its workshop order vehicle', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ invoice: { findMany } } as never),
      'invoice',
    ).search(
      ctx('W-90UA', {
        siteScope: { activeSiteId: 'site-a', siteIds: ['site-a'] },
      }),
    );
    const clauses = (
      findMany.mock.calls as [{ where: { AND: [{ OR: unknown[] }] } }][]
    ).flatMap(([args]) => args.where.AND[0].OR);
    const plate = { plate_normalized: { equals: 'W90UA' } };
    // plate_after_district sits next to it as a separate OR clause (AUT-2491)
    expect(clauses).toContainEqual({
      vehicle: expect.objectContaining({
        tenant_id: 'tenant-a',
        OR: expect.arrayContaining([plate]),
      }),
    });
    expect(clauses).toContainEqual({
      workshop_order: {
        tenant_id: 'tenant-a',
        vehicle: expect.objectContaining({
          tenant_id: 'tenant-a',
          OR: expect.arrayContaining([plate]),
        }),
      },
    });
  });

  it('skips the query for an email address', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const part = provider(
      createSearchProviders({ catalogItem: { findMany } } as never),
      'part',
    );
    await part.search(ctx('max@example.com'));
    expect(findMany).not.toHaveBeenCalled();
  });

  it('matches VIN-shaped scanner input by EAN/OEM only (exact tier)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const part = provider(
      createSearchProviders({ catalogItem: { findMany } } as never),
      'part',
    );
    await part.search(ctx('WVWZZZ1KZAW123456'));
    expect(findMany).toHaveBeenCalledTimes(1);
    const [args] = findMany.mock.calls[0];
    expect(args.where.OR).toEqual(
      expect.arrayContaining([{ ean: expect.any(String) }]),
    );
    expect(args.where.tenant_id).toBe('tenant-a');
  });

  it.each(['0 986 494 123', '0986494123', '0986-494-123', '04009026100071'])(
    'matches phone-shaped input %p on SKU, sku_search and EAN/OEM with tenant scope',
    async (input) => {
      const findMany = jest.fn().mockResolvedValue([]);
      const part = provider(
        createSearchProviders({ catalogItem: { findMany } } as never),
        'part',
      );
      await part.search(ctx(input));
      expect(findMany).toHaveBeenCalledTimes(3);
      const exactWhere = findMany.mock.calls[0][0].where;
      expect(exactWhere.tenant_id).toBe('tenant-a');
      expect(exactWhere.OR).toEqual(
        expect.arrayContaining([
          { sku: { equals: input, mode: 'insensitive' } },
          {
            sku_search: {
              equals: input.replace(/[^A-Za-z0-9]/g, ''),
              mode: 'insensitive',
            },
          },
          { ean: input },
        ]),
      );
      for (const [args] of findMany.mock.calls) {
        expect(args.where.tenant_id).toBe('tenant-a');
      }
    },
  );

  it('matches a part SKU on its separator-free form and keeps the tenant scope', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ catalogItem: { findMany } } as never),
      'part',
    ).search(ctx('OF 1007'));
    expect(findMany).toHaveBeenCalled();
    for (const [args] of findMany.mock.calls) {
      expect(args.where.tenant_id).toBe('tenant-a');
      expect(JSON.stringify(args.where.OR)).toContain('"sku_search":{');
      expect(JSON.stringify(args.where.OR)).toContain('OF1007');
    }
  });

  it('links a part to its ledger with an encoded SKU and no siteId', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'p1',
        sku: 'BP 1/2',
        name: 'Brake pad',
        ean: null,
        oem_normalized: [],
      },
    ]);
    const [result] = await provider(
      createSearchProviders({
        catalogItem: { findMany },
        inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseOrderItem: { findMany: jest.fn().mockResolvedValue([]) },
        stockTransferLine: { findMany: jest.fn().mockResolvedValue([]) },
      } as never),
      'part',
    ).search(ctx('brake'));
    expect(result).toMatchObject({
      type: 'part',
      title: 'Brake pad',
      subtitle: 'BP 1/2',
      href: '/inventory/p1/ledger?sku=BP%201%2F2',
    });
    expect(result.siteId).toBeUndefined();
  });

  describe('part stock of the active site', () => {
    const dec = (n: number) => new Prisma.Decimal(n);
    function partProvider(stocks: unknown[], poLines: unknown[] = []) {
      const stockFindMany = jest.fn().mockResolvedValue(stocks);
      const catalogFindMany = jest.fn().mockResolvedValue([
        {
          id: 'p1',
          sku: 'OF-1007',
          name: 'Oil Filter',
          ean: null,
          oem_normalized: [],
        },
        {
          id: 'p2',
          sku: 'OF-1008',
          name: 'Oil Filter 2',
          ean: null,
          oem_normalized: [],
        },
      ]);
      const part = provider(
        createSearchProviders({
          catalogItem: { findMany: catalogFindMany },
          inventoryStock: { findMany: stockFindMany },
          purchaseOrderItem: { findMany: jest.fn().mockResolvedValue(poLines) },
          stockTransferLine: { findMany: jest.fn().mockResolvedValue([]) },
        } as never),
        'part',
      );
      return { part, stockFindMany };
    }

    it('reports available quantity and the fullest bin, excluding staging and transit', async () => {
      const { part, stockFindMany } = partProvider([
        {
          catalog_item_id: 'p1',
          quantity_on_hand: dec(10),
          quantity_reserved: dec(2),
          location_id: 'l1',
          location: { code: 'WH-A01', name: 'Regal A, Fach 01' },
        },
        {
          catalog_item_id: 'p1',
          quantity_on_hand: dec(6),
          quantity_reserved: dec(0),
          location_id: 'l2',
          location: { code: 'WH-A02', name: 'Regal B, Fach 02' },
        },
      ]);
      const results = await part.search(ctx('oil filter'));

      expect(results.find((r) => r.id === 'p1')).toMatchObject({
        availableQuantity: 14,
        binLocation: 'WH-A01 — Regal A, Fach 01',
        binLocationMore: 1,
      });
      expect(stockFindMany.mock.calls[0][0].where).toMatchObject({
        tenant_id: 'tenant-a',
        site_id: 'site-a',
        location: {
          type: { notIn: ['staging_tote', 'in_transit', 'blocked'] },
        },
      });
    });

    it.each([
      [
        'two bins',
        [
          ['b', 10, 0],
          ['a', 4, 0],
        ],
      ],
      [
        'tie on available stock',
        [
          ['b', 5, 0],
          ['a', 5, 0],
          ['c', 5, 0],
        ],
      ],
      [
        'no bin has available stock',
        [
          ['b', 2, 2],
          ['a', 0, 0],
        ],
      ],
      ['single bin', [['a', 3, 1]]],
    ] as const)(
      'AUT-2292: list and Ctrl+K show the same Lagerort and +N (%s)',
      async (_name, bins) => {
        const rows = bins.map(([id, onHand, reserved]) => ({
          location_id: id,
          quantity_on_hand: dec(onHand),
          quantity_reserved: dec(reserved),
          location: { code: `WH-${id}`, name: 'Standardplatz' },
        }));
        const { part } = partProvider(
          rows.map((row) => ({ ...row, catalog_item_id: 'p1' })),
        );
        const hit = (await part.search(ctx('oil filter'))).find(
          (r) => r.id === 'p1',
        );
        const listRow = transformInventoryListItem(
          {
            id: 'p1',
            sku: 'OF-1007',
            name: 'Oil Filter',
            tenant_id: 'tenant-a',
            brand: null,
            retail_price: dec(1),
            cost_price: null,
            revision: 1n,
            stocks: rows.map((row) => ({
              ...row,
              id: row.location_id,
              location: { ...row.location, site_id: 'site-a', type: 'bin' },
            })),
            superseded_by: null,
            defaultLocations: [],
            vendorArticles: [],
          } as never,
          {
            sumAtp: () => ({
              quantityOnHand: dec(1),
              quantityAvailable: dec(1),
            }),
          } as never,
          'site-a',
        );

        expect(hit?.binLocation).toBe(listRow.warehouse_location);
        expect(hit?.binLocationMore).toBe(listRow.warehouse_location_more);
      },
    );

    it('reports the open on-order quantity of the part, zero otherwise', async () => {
      const { part } = partProvider(
        [],
        [
          {
            catalog_item_id: 'p1',
            quantity: dec(6),
            quantity_received: dec(2),
            purchase_order: {
              id: 'po1',
              order_number: 'PO-2026-0002',
              vendor: { name: 'Mahle' },
            },
          },
        ],
      );
      const results = await part.search(ctx('oil filter'));

      expect(results.find((r) => r.id === 'p1')?.onOrderQuantity).toBe(4);
      expect(results.find((r) => r.id === 'p2')?.onOrderQuantity).toBe(0);
    });

    it('shows zero for a part without stock at the site', async () => {
      const { part } = partProvider([]);
      const results = await part.search(ctx('oil filter'));

      expect(results.find((r) => r.id === 'p2')).toMatchObject({
        availableQuantity: 0,
        binLocation: null,
      });
    });

    it('omits quantity and bin without an active site', async () => {
      const { part, stockFindMany } = partProvider([]);
      const results = await part.search(
        ctx('oil filter', { siteScope: { activeSiteId: null, siteIds: [] } }),
      );

      expect(stockFindMany).not.toHaveBeenCalled();
      expect(results[0].availableQuantity).toBeUndefined();
    });
  });
});

describe('external id (incadea) matching and new providers', () => {
  it('matches customers and vehicles by external_id on exact/prefix tiers only', async () => {
    const extFindMany = jest
      .fn()
      .mockResolvedValueOnce([{ entity_id: 'c1' }])
      .mockResolvedValueOnce([]);
    const custFindMany = jest.fn().mockResolvedValue([
      {
        id: 'c1',
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
        email: null,
        phone: null,
      },
    ]);
    const custHits = await provider(
      createSearchProviders({
        customer: { findMany: custFindMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
        externalIdMapping: { findMany: extFindMany },
      } as never),
      'customer',
    ).search(ctx('00123'));

    expect(custHits.map((h) => [h.id, h.score])).toEqual([['c1', 1]]);
    expect(extFindMany).toHaveBeenCalledTimes(2);
    expect(extFindMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-a',
      entity_type: 'CUSTOMER',
      external_id: { equals: '00123', mode: 'insensitive' },
    });

    const vehExtFindMany = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ entity_id: 'v1' }]);
    const vehFindMany = jest
      .fn()
      .mockResolvedValue([])
      // The contains tier asks first (it has no external id to resolve), then exact, then prefix.
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'v1',
          make: 'VW',
          model: 'Golf',
          plate: 'W 123 A',
          vin: null,
          site_id: null,
        },
      ]);
    const vehHits = await provider(
      createSearchProviders({
        vehicle: { findMany: vehFindMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
        externalIdMapping: { findMany: vehExtFindMany },
      } as never),
      'vehicle',
    ).search(ctx('FZ-99'));

    expect(vehHits.map((h) => [h.id, h.score])).toEqual([['v1', 0.8]]);
  });

  it('shows the appointment start as TT.MM.JJJJ, HH:mm and never with a two-digit year', async () => {
    const findMany = jest.fn().mockResolvedValue([APPOINTMENT_ROW]);
    const providers = createSearchProviders({
      workshopOrder: { findMany },
    } as never);
    const [de] = await provider(providers, 'appointment').search(
      ctx('WO-2026-1', {
        siteScope: { activeSiteId: 'site-a', siteIds: ['site-a'] },
      }),
    );
    expect(de.subtitle).toContain('24.10.2026, 11:00');
    expect(de.subtitle).not.toMatch(/\b\d{2}\.\d{2}\.\d{2},/);
    const [en] = await provider(providers, 'appointment').search(
      ctx('WO-2026-1', {
        lang: 'en',
        siteScope: { activeSiteId: 'site-a', siteIds: ['site-a'] },
      }),
    );
    expect(en.subtitle).toContain('24/10/2026, 11:00');
  });

  it('filters appointments to scheduled orders and redacts TECH customer contact', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'appointment',
    ).search(
      ctx('WO-2026-1', {
        role: 'TECH',
        siteScope: { activeSiteId: 'site-a', siteIds: ['site-a'] },
      }),
    );
    expect(findMany.mock.calls[0][0].where.AND).toContainEqual({
      scheduled_start_at: { not: null },
    });

    const emailCalls = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        workshopOrder: { findMany: emailCalls },
      } as never),
      'appointment',
    ).search(ctx('max@example.com', { role: 'TECH' }));
    expect(emailCalls).not.toHaveBeenCalled();
  });

  it('searches finalized credit notes only and restricts HR/company providers to OWNER/ADMIN', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const providers = createSearchProviders({
      creditNote: { findMany },
    } as never);
    await provider(providers, 'credit_note').search(
      ctx('GS-2026-1', {
        siteScope: { activeSiteId: 'site-a', siteIds: ['site-a'] },
      }),
    );
    expect(findMany.mock.calls[0][0].where.AND).toContainEqual({
      credit_number: { not: null },
    });

    for (const adminType of [
      'employee',
      'user',
      'legal_entity',
      'site',
    ] as const) {
      expect(provider(providers, adminType).allowedRoles).toEqual([
        'OWNER',
        'ADMIN',
      ]);
    }
  });
});

describe('tyre set provider', () => {
  it('registers tyre_set right after vehicle and stock_vehicle', () => {
    const { prisma } = createPrismaMock();
    const types = createSearchProviders(prisma).map((p) => p.type);
    const stockIndex = types.indexOf('stock_vehicle');
    expect(types[stockIndex + 1]).toBe('tyre_set');
  });

  it('excludes TECH and DEMO (no tyre.set.read) and allows OWNER, ADMIN, SALES', () => {
    const { prisma } = createPrismaMock();
    const tyreProvider = provider(createSearchProviders(prisma), 'tyre_set');
    expect(tyreProvider.allowedRoles).toEqual(['OWNER', 'ADMIN', 'SALES']);
  });

  it('WHEN searching "Winterräder T-1130QA" THEN that set is a hit with status, location/bin, and customer', async () => {
    const row = {
      id: 'ts1',
      number: 'TS-000001',
      label: 'Winterräder T-1130QA',
      status: 'IN_STORAGE',
      bin_label: 'A3',
      site_id: 'site-a',
      location: { code: 'R1' },
      customer: {
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
      },
    };
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([row])
      .mockResolvedValue([]);
    const results = await provider(
      createSearchProviders({ tyreSet: { findMany } } as never),
      'tyre_set',
    ).search(ctx('Winterräder T-1130QA'));

    expect(results).toEqual([
      {
        type: 'tyre_set',
        id: 'ts1',
        title: 'Winterräder T-1130QA',
        subtitle: 'TS-000001 · IN_STORAGE · R1 · A3 · Max Mustermann',
        href: '/workshop/tyre-storage/ts1',
        score: 1,
        siteId: 'site-a',
      },
    ]);
    expect(findMany.mock.calls[0][0].take).toBe(5);
  });

  it('omits location and bin from subtitle when not IN_STORAGE', async () => {
    const row = {
      id: 'ts2',
      number: 'TS-000002',
      label: 'Sommerräder W-1130QA',
      status: 'ON_VEHICLE',
      bin_label: 'A3',
      site_id: 'site-a',
      location: { code: 'R1' },
      customer: {
        first_name: 'Max',
        last_name: 'Mustermann',
        company_name: null,
      },
    };
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([row])
      .mockResolvedValue([]);
    const [result] = await provider(
      createSearchProviders({ tyreSet: { findMany } } as never),
      'tyre_set',
    ).search(ctx('W-1130QA'));

    expect(result.subtitle).toBe('TS-000002 · ON_VEHICLE · Max Mustermann');
  });

  it('WHEN searching "TS-000042" THEN the set number is matched', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ tyreSet: { findMany } } as never),
      'tyre_set',
    ).search(ctx('TS-000042'));

    const { where } = findMany.mock.calls[0][0];
    expect(where.OR).toContainEqual({
      number: { equals: 'TS-000042', mode: 'insensitive' },
    });
  });

  it('WHEN searching the code printed on the label THEN the set id start is matched within the tenant', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ tyreSet: { findMany } } as never),
      'tyre_set',
    ).search(ctx('038AB8D5'));

    const byCode = findMany.mock.calls.filter(([args]) =>
      args.where.OR.some((clause: any) => clause.id),
    );
    expect(byCode.length).toBeGreaterThan(0);
    for (const [{ where }] of byCode) {
      expect(where.OR).toContainEqual({ id: { startsWith: '038ab8d5' } });
      expect(where.tenant_id).toBe('tenant-a');
    }
  });

  it('scopes nested vehicle and customer filters to tenant_id and fails closed without sites', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ tyreSet: { findMany } } as never),
      'tyre_set',
    ).search(ctx('W-1130QA'));

    const { where } = findMany.mock.calls[0][0];
    const vehicleClause = where.OR.find((c: any) => c.vehicle);
    const customerClause = where.OR.find((c: any) => c.customer);
    expect(vehicleClause.vehicle.tenant_id).toBe('tenant-a');
    expect(customerClause.customer.tenant_id).toBe('tenant-a');

    const emptyFind = jest.fn();
    const emptyHits = await provider(
      createSearchProviders({ tyreSet: { findMany: emptyFind } } as never),
      'tyre_set',
    ).search(
      ctx('W-1130QA', { siteScope: { activeSiteId: null, siteIds: [] } }),
    );
    expect(emptyHits).toEqual([]);
    expect(emptyFind).not.toHaveBeenCalled();
  });
});

describe('inventory count provider', () => {
  const row = PROVIDER_FIXTURES.inventory_count.row;

  it('WHEN searching "IV-2026-0002" THEN the stocktake is a hit that opens its detail page', async () => {
    const findMany = jest.fn().mockResolvedValue([row]);
    const hits = await provider(
      createSearchProviders({ inventoryCount: { findMany } } as never),
      'inventory_count',
    ).search(ctx('IV-2026-0002'));

    expect(hits[0]).toMatchObject({
      type: 'inventory_count',
      id: 'ic1',
      title: 'IV-2026-0002',
      subtitle: 'COUNTING · Wien',
      href: '/inventory-counts/ic1',
    });
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-a',
      site_id: { in: expect.any(Array) },
    });
  });

  it('WHEN the query is a name THEN the count description is matched', async () => {
    const findMany = jest.fn().mockResolvedValue([row]);
    await provider(
      createSearchProviders({ inventoryCount: { findMany } } as never),
      'inventory_count',
    ).search(ctx('Jahresinventur'));

    expect(findMany.mock.calls[0][0].where.AND[0]).toHaveProperty(
      'description',
    );
  });

  it('is limited to roles with stock.count.read, so TECH and DEMO get no group', () => {
    const roles = provider(
      createSearchProviders({} as never),
      'inventory_count',
    ).allowedRoles;
    expect(roles).toEqual(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING']);
  });
});

describe('stock transfer provider', () => {
  const row = PROVIDER_FIXTURES.stock_transfer.row;

  it('WHEN searching "TR-2026-0006" THEN the transfer is a hit with status and direction', async () => {
    const findMany = jest.fn().mockResolvedValue([row]);
    const hits = await provider(
      createSearchProviders({ stockTransfer: { findMany } } as never),
      'stock_transfer',
    ).search(ctx('TR-2026-0006'));

    expect(hits[0]).toMatchObject({
      type: 'stock_transfer',
      id: 'st1',
      title: 'TR-2026-0006',
      subtitle: 'REQUESTED · Wien → Graz',
      href: '/stock-transfers/st1',
    });
  });

  it('matches the partial number "0006" by contains', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ stockTransfer: { findMany } } as never),
      'stock_transfer',
    ).search(ctx('0006'));

    const wheres = findMany.mock.calls.map(
      ([args]) => args.where.AND[0].transfer_number,
    );
    expect(wheres).toContainEqual({ contains: '0006', mode: 'insensitive' });
  });

  it('scopes to tenant_id and to transfers touching a member site, and fails closed without sites', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ stockTransfer: { findMany } } as never),
      'stock_transfer',
    ).search(ctx('TR-2026-0006'));

    const { where } = findMany.mock.calls[0][0];
    expect(where.tenant_id).toBe('tenant-a');
    expect(where.AND[1].OR).toEqual([
      { from_site_id: { in: ['site-a'] } },
      { to_site_id: { in: ['site-a'] } },
    ]);

    const emptyFind = jest.fn();
    const emptyHits = await provider(
      createSearchProviders({
        stockTransfer: { findMany: emptyFind },
      } as never),
      'stock_transfer',
    ).search(
      ctx('TR-2026-0006', { siteScope: { activeSiteId: null, siteIds: [] } }),
    );
    expect(emptyHits).toEqual([]);
    expect(emptyFind).not.toHaveBeenCalled();
  });

  it('returns a transfer between two member sites once', async () => {
    const findMany = jest.fn().mockResolvedValue([row]);
    const hits = await provider(
      createSearchProviders({ stockTransfer: { findMany } } as never),
      'stock_transfer',
    ).search(
      ctx('TR-2026-0006', {
        siteScope: { activeSiteId: 'site-b', siteIds: ['site-a', 'site-b'] },
      }),
    );
    expect(findMany.mock.calls.length).toBeGreaterThan(3);
    expect(hits.map((h) => h.id)).toEqual(['st1']);
  });

  it('ranks an incoming transfer by the active destination site', async () => {
    const findMany = jest.fn().mockResolvedValue([row]);
    const hits = await provider(
      createSearchProviders({ stockTransfer: { findMany } } as never),
      'stock_transfer',
    ).search(
      ctx('TR-2026-0006', {
        siteScope: { activeSiteId: 'site-b', siteIds: ['site-b'] },
      }),
    );
    expect(hits[0].siteId).toBe('site-b');
  });

  it('matches a site name on either end of the transfer, scoped to the tenant', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ stockTransfer: { findMany } } as never),
      'stock_transfer',
    ).search(ctx('Graz'));

    const { where } = findMany.mock.calls[0][0];
    expect(where.AND[0].OR).toEqual([
      {
        from_site: {
          tenant_id: 'tenant-a',
          name: { equals: 'Graz', mode: 'insensitive' },
        },
      },
      {
        to_site: {
          tenant_id: 'tenant-a',
          name: { equals: 'Graz', mode: 'insensitive' },
        },
      },
    ]);
  });

  it('allows exactly OWNER, ADMIN, SALES and DEMO (no TECH, no API_KEY)', () => {
    const { allowedRoles } = provider(
      createSearchProviders({} as never),
      'stock_transfer',
    );
    expect(allowedRoles).not.toContain('TECH');
    expect(allowedRoles).toEqual(['OWNER', 'ADMIN', 'SALES', 'DEMO']);
  });
});

describe('legacy open item provider', () => {
  const row = PROVIDER_FIXTURES.legacy_open_item.row;

  it('scopes to tenant and the current snapshot and matches doc_no exact and prefix only', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({ legacyDocument: { findMany } } as never),
      'legacy_open_item',
    ).search(ctx('RE-A-1001'));

    expect(findMany).toHaveBeenCalledTimes(2);
    for (const [args] of findMany.mock.calls) {
      expect(args.where).toMatchObject({
        tenant_id: 'tenant-a',
        doc_type: 'OPEN_ITEM',
        superseded_by_run_id: null,
        migration_run: { status: 'APPLIED' },
      });
    }
    expect(findMany.mock.calls.map(([args]) => args.where.doc_no)).toEqual([
      { equals: 'RE-A-1001', mode: 'insensitive' },
      { startsWith: 'RE-A-1001', mode: 'insensitive' },
    ]);
  });

  it('shows number, customer and remaining amount and opens the list filtered on the item', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([row])
      .mockResolvedValue([]);
    const hits = await provider(
      createSearchProviders({ legacyDocument: { findMany } } as never),
      'legacy_open_item',
    ).search(ctx('RE-A-1001'));
    expect(hits).toEqual([
      {
        type: 'legacy_open_item',
        id: 'lo1',
        title: 'RE-A-1001',
        subtitle: 'Max Mustermann · 120.50 EUR',
        href: '/finance/legacy-open-items?search=RE-A-1001',
        score: 1,
      },
    ]);
  });

  it('is empty for input that is no document number (email, phone) and without a hit', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const p = provider(
      createSearchProviders({ legacyDocument: { findMany } } as never),
      'legacy_open_item',
    );
    expect(await p.search(ctx('max@example.test'))).toEqual([]);
    expect(await p.search(ctx('RE-A-9999'))).toEqual([]);
  });

  it('is limited to the roles holding legacy_open_item.read', () => {
    const p = provider(createSearchProviders({} as never), 'legacy_open_item');
    expect([...p.allowedRoles].sort()).toEqual([
      'ACCOUNTING',
      'ADMIN',
      'OWNER',
    ]);
    for (const role of ['SALES', 'TECH', 'DEMO', 'API_KEY']) {
      expect(p.allowedRoles).not.toContain(role);
    }
  });

  it('finds a part by EAN and shows how it matched', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'p9',
        sku: 'OF-1',
        name: 'Oil filter',
        ean: '4009026100071',
        oem_normalized: [],
      },
    ]);
    const [result] = await provider(
      createSearchProviders({
        catalogItem: { findMany },
        inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseOrderItem: { findMany: jest.fn().mockResolvedValue([]) },
        stockTransferLine: { findMany: jest.fn().mockResolvedValue([]) },
      } as never),
      'part',
    ).search(ctx('4009026100071'));
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-a',
      OR: expect.arrayContaining([{ ean: '4009026100071' }]),
    });
    expect(result.subtitle).toBe('OF-1 · EAN 4009026100071');
  });

  it('finds a part by OEM number with separators and labels the hit', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'p9',
        sku: 'OF-1',
        name: 'Oil',
        ean: null,
        oem_normalized: ['04E115561'],
      },
    ]);
    const [result] = await provider(
      createSearchProviders({
        catalogItem: { findMany },
        inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseOrderItem: { findMany: jest.fn().mockResolvedValue([]) },
        stockTransferLine: { findMany: jest.fn().mockResolvedValue([]) },
      } as never),
      'part',
    ).search(ctx('04E-115 561'));
    expect(findMany.mock.calls[0][0].where.OR).toEqual(
      expect.arrayContaining([{ oem_normalized: { has: '04E115561' } }]),
    );
    expect(result.subtitle).toBe('OF-1 · OEM 04E-115 561');
  });
});

describe('fuzzy matching (AUT-1248)', () => {
  const CUSTOMER = {
    id: 'c1',
    first_name: 'Max',
    last_name: 'Mustermann',
    company_name: null,
    email: null,
    phone: null,
  };

  function containsMatch(condition: any, row: any): boolean {
    return Object.entries(condition).every(([field, filter]: [string, any]) =>
      String(row[field] ?? '')
        .toLowerCase()
        .includes(String(filter.contains).toLowerCase()),
    );
  }

  function whereMatches(where: any, row: any): boolean {
    const group = (condition: any) =>
      condition.AND
        ? condition.AND.every((c: any) => containsMatch(c, row))
        : containsMatch(condition, row);
    return (where.OR ?? []).some(group);
  }

  /**
   * Evaluates the candidate query against `rows` like the database would (fragment `contains`, AND/OR, `take`), in the
   * provider's order. Queries that are not fragment candidate queries (exact, prefix, contains tiers) find nothing.
   */
  function candidateOnlyMock(field: string, rows: Record<string, unknown>[]) {
    return jest.fn().mockImplementation((args: any) => {
      const fragmentQuery = args.where.OR?.some(
        (c: any) => c[field]?.contains || c.AND?.some((a: any) => a[field]),
      );
      return Promise.resolve(
        fragmentQuery
          ? rows
              .filter((row) => whereMatches(args.where, row))
              .slice(0, args.take)
          : [],
      );
    });
  }

  it.each(['Musterman', 'Mustremann', 'Mustermnn'])(
    'finds Max Mustermann for the typo %s as a tenant-scoped similarity hit',
    async (typo) => {
      const findMany = candidateOnlyMock('last_name', [CUSTOMER]);
      const results = await provider(
        createSearchProviders({
          customer: { findMany },
          customFieldDefinition: NO_CUSTOM_FIELDS,
        } as never),
        'customer',
      ).search(ctx(typo));
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ id: 'c1', fuzzy: true });
      expect(results[0].score).toBeLessThan(0.5);
      for (const [{ where }] of findMany.mock.calls) {
        expect(where.tenant_id).toBe('tenant-a');
      }
    },
  );

  it('finds the customer "Turboschrauber" for a typo', async () => {
    const turbo = {
      ...CUSTOMER,
      id: 'c2',
      first_name: 'Karl',
      last_name: 'Turboschrauber',
    };
    const findMany = candidateOnlyMock('last_name', [turbo]);
    const results = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Turboschraber'));
    expect(results).toMatchObject([{ id: 'c2', fuzzy: true }]);
  });

  it('still finds the target when more than 100 other rows share a fragment and sort before it', async () => {
    const decoys = Array.from({ length: 150 }, (_, i) => ({
      ...CUSTOMER,
      id: `d${i}`,
      first_name: 'Anna',
      last_name: `${['Hart', 'Hof', 'Kauf', 'Leh', 'Her'][i % 5]}${i}mann`,
    }));
    const findMany = candidateOnlyMock('last_name', [...decoys, CUSTOMER]);
    const results = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Mustremann'));
    expect(results).toMatchObject([{ id: 'c1', fuzzy: true }]);
  });

  it('finds the part "Bremsbelag" for "Bremsbelg" among many alphabetically earlier parts', async () => {
    const decoys = Array.from({ length: 150 }, (_, i) => ({
      id: `x${i}`,
      sku: `X${i}`,
      name: `Bremsscheibe ${i}`,
      ean: null,
      oem_normalized: [],
    }));
    const findMany = candidateOnlyMock('name', [
      ...decoys,
      {
        id: 'p1',
        sku: 'BB-1',
        name: 'Bremsbelag vorne',
        ean: null,
        oem_normalized: [],
      },
    ]);
    const results = await provider(
      createSearchProviders({
        catalogItem: { findMany },
        inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseOrderItem: { findMany: jest.fn().mockResolvedValue([]) },
        stockTransferLine: { findMany: jest.fn().mockResolvedValue([]) },
      } as never),
      'part',
    ).search(ctx('Bremsbelg'));
    expect(results).toMatchObject([{ id: 'p1', fuzzy: true }]);
  });

  it('does not return unrelated names', async () => {
    const findMany = candidateOnlyMock('last_name', [
      { ...CUSTOMER, last_name: 'Zimmermann', first_name: 'Anna' },
    ]);
    const results = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Musterman'));
    expect(results).toEqual([]);
  });

  it('does not run similarity for a document number with a typo', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const results = await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'workshop_order',
    ).search(ctx('WO-2026-0002'));
    expect(results).toEqual([]);
    const customer = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        customer: { findMany: customer },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('WO-2026-0002'));
    expect(customer).not.toHaveBeenCalled();
  });

  it('skips the similarity query when there are enough exact hits', async () => {
    const rows = ['1', '2', '3'].map((id) => ({ ...CUSTOMER, id }));
    const findMany = jest.fn().mockResolvedValue(rows);
    const results = await provider(
      createSearchProviders({
        customer: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'customer',
    ).search(ctx('Mustermann'));
    expect(results.every((result) => !result.fuzzy)).toBe(true);
    for (const [{ take }] of findMany.mock.calls) {
      expect(take).toBe(5);
    }
  });

  it.each([
    {
      type: 'vendor' as const,
      model: 'vendor',
      q: 'Autotele Huber',
      row: {
        id: 'v1',
        name: 'Autoteile Huber',
        email: 'a@b.at',
        account_number: 'K1',
      },
    },
    {
      type: 'employee' as const,
      model: 'employee',
      q: 'Hanes Gruber',
      row: { id: 'e1', name: 'Hannes Gruber', user: null },
    },
  ])('wires the $type name', async ({ type, model, q, row }) => {
    const candidates = candidateOnlyMock('name', [row]);
    // The mock row is an active record: the vendor query for deactivated ones finds nothing.
    const findMany = jest.fn((args: { where: { is_active?: boolean } }) =>
      args.where.is_active === false ? Promise.resolve([]) : candidates(args),
    );
    const found = await provider(
      createSearchProviders({ [model]: { findMany } } as never),
      type,
    ).search(ctx(q));
    expect(found).toMatchObject([{ id: row.id, fuzzy: true }]);
  });

  it('matches a plate with one differing character only', async () => {
    const findMany = candidateOnlyMock('plate_normalized', [
      {
        id: 'v1',
        make: 'VW',
        model: 'Golf',
        plate: 'W 12345 A',
        plate_normalized: 'W12345A',
        vin: null,
        site_id: null,
      },
      {
        id: 'v2',
        make: 'VW',
        model: 'Polo',
        plate: 'W 99999 B',
        plate_normalized: 'W99999B',
        vin: null,
        site_id: null,
      },
    ]);
    const results = await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx('W 12845 A'));
    expect(results).toMatchObject([{ id: 'v1', fuzzy: true }]);
  });
});

describe('mechanic task provider and the TECH dead ends (AUT-1495)', () => {
  const taskRow = {
    id: 'task-1',
    title: 'Ölservice',
    workshop_order: {
      order_number: 'WO-2026-0004',
      site_id: 'site-a',
      vehicle: { make: 'Renault', model: 'Clio', plate: 'W-90UA' },
    },
  };
  const techCtx = (q: string) =>
    ctx(q, {
      role: 'TECH',
      siteScope: { activeSiteId: 'site-a', siteIds: ['site-a'] },
    });
  const build = (findMany: jest.Mock) =>
    provider(
      createSearchProviders({ workshopTask: { findMany } } as never),
      'mechanic_task',
    );

  it('is the only type TECH may receive; records that open blocked pages are office-only', () => {
    const providers = createSearchProviders({} as never);
    const forTech = providers.filter((p) => p.allowedRoles.includes('TECH'));
    expect(forTech.map((p) => p.type)).toEqual(['mechanic_task']);
    expect(provider(providers, 'mechanic_task').allowedRoles).toEqual(['TECH']);
  });

  it('opens the mechanic task for a plate hit, scoped to tenant, mechanic and open tasks', async () => {
    const findMany = jest.fn().mockResolvedValue([taskRow]);
    const hits = await build(findMany).search(techCtx('W-90UA'));

    expect(hits[0]).toMatchObject({
      type: 'mechanic_task',
      id: 'task-1',
      title: 'Ölservice',
      subtitle: 'WO-2026-0004 · Renault Clio · W-90UA',
      href: '/mechanic/tasks/task-1',
      siteId: 'site-a',
    });
    const { where } = findMany.mock.calls[0][0];
    expect(where.tenant_id).toBe('tenant-a');
    expect(where.status).toEqual({ not: 'DONE' });
    expect(where.workshop_order.site_id).toEqual({ in: ['site-a'] });
    const mechanic = {
      tenant_id: 'tenant-a',
      is_active: true,
      role: 'MECHANIC',
      user: {
        OR: [{ firebaseUid: 'uid-1' }, { email: 'mech@example.test' }],
      },
    };
    expect(where.AND[1].OR).toEqual([
      { mechanic },
      { mechanic_id: null, workshop_order: { mechanic } },
    ]);
  });

  it('finds tasks by title and by order number', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await build(findMany).search(techCtx('Bremsbeläge'));
    expect(findMany.mock.calls[0][0].where.AND[0].OR).toContainEqual({
      title: { equals: 'Bremsbeläge', mode: 'insensitive' },
    });
    findMany.mockClear();
    await build(findMany).search(techCtx('WO-2026-0004'));
    expect(findMany.mock.calls[0][0].where.AND[0].OR).toContainEqual({
      workshop_order: {
        order_number: { equals: 'WO-2026-0004', mode: 'insensitive' },
      },
    });
  });

  it('WHEN a mechanic types "WO" THEN tasks of orders starting with WO- match (AUT-2610)', async () => {
    const findMany = jest.fn().mockResolvedValue([taskRow]);
    const hits = await build(findMany).search(techCtx('WO'));

    expect(hits).toHaveLength(1);
    expect(findMany.mock.calls[0][0].where.AND[0].OR).toContainEqual({
      workshop_order: {
        order_number: { startsWith: 'WO-', mode: 'insensitive' },
      },
    });
  });

  it('returns nothing without a signed-in user and never queries tasks', async () => {
    const findMany = jest.fn().mockResolvedValue([taskRow]);
    const noUser = { ...techCtx('W-90UA'), authUser: null };
    expect(await build(findMany).search(noUser)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('VehicleNoticeSearchProvider (AUT-1798)', () => {
  const row = PROVIDER_FIXTURES.vehicle_notice.row;
  const search = (findMany: jest.Mock, q: string) =>
    provider(
      createSearchProviders({ vehicleNotice: { findMany } } as never),
      'vehicle_notice',
    ).search(ctx(q));

  it('WHEN searching "uia-rc-77" THEN the code is one hit that opens the filtered list', async () => {
    const findMany = jest.fn().mockResolvedValue([row]);
    const hits = await search(findMany, 'uia-rc-77');

    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      type: 'vehicle_notice',
      id: 'UIA-RC-77',
      title: 'UIA-RC-77',
      subtitle: 'RECALL · Airbag',
      href: '/vehicles/open-campaigns?code=UIA-RC-77',
    });
  });

  it('matches a code fragment case-insensitively and only open campaigns and recalls of the tenant', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await search(findMany, 'rc-77');

    const wheres = findMany.mock.calls.map(([args]) => args.where);
    expect(wheres).toContainEqual(
      expect.objectContaining({
        external_ref: { contains: 'rc-77', mode: 'insensitive' },
        tenant_id: 'tenant-a',
        status: 'OPEN',
        type: { in: ['CAMPAIGN', 'RECALL'] },
      }),
    );
  });

  it('shows every matching code once even when one code fills the read window', async () => {
    const notice = (external_ref: string) => ({
      external_ref,
      type: 'RECALL',
      title: 'Airbag',
    });
    const crowded = Array.from({ length: 5 }, () => notice('BMW-77-A'));
    const findMany = jest.fn(({ where }) => {
      const excluded: string[] = where.external_ref.notIn ?? [];
      if (excluded.length === 0) return Promise.resolve(crowded);
      return Promise.resolve(
        excluded.includes('UIA-RC-77') ? [] : [notice('UIA-RC-77')],
      );
    });

    const hits = await search(findMany, '77');

    expect(hits.map((hit) => hit.id)).toEqual(['BMW-77-A', 'UIA-RC-77']);
    expect(
      findMany.mock.calls.map(([args]) => args.where.external_ref.notIn),
    ).toContainEqual(['BMW-77-A']);
    for (const [{ take }] of findMany.mock.calls) expect(take).toBe(5);
  });

  it('returns no hit for a notice without a code and issues no query for a uuid', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([{ external_ref: null, type: 'RECALL', title: 'x' }]);
    expect(await search(findMany, 'UIA-RC-77')).toEqual([]);

    findMany.mockClear();
    await search(findMany, '3f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b');
    expect(findMany).not.toHaveBeenCalled();
  });

  it('is limited to the roles that may plan open campaigns', () => {
    const p = provider(createSearchProviders({} as never), 'vehicle_notice');
    const operation = OPERATION_TABLE['VehicleNoticeController.listOpen'];
    if (operation.kind !== 'protected')
      throw new Error('expected a protected operation');
    expect(operation.permissions).toEqual(['vehicle.notice.plan']);
    expect([...p.allowedRoles].sort()).toEqual([...operation.legacy].sort());
  });
});

describe('bills of other companies (S8)', () => {
  it.each([
    ['a number', 'ER-2026-1'],
    ['an id', '3f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b'],
  ])(
    'limits the search by %s to the companies of the caller',
    async (_c, q) => {
      const { prisma, calls } = createPrismaMock();
      await provider(createSearchProviders(prisma), 'purchase_invoice').search(
        ctx(q),
      );

      expect(calls.length).toBeGreaterThan(0);
      for (const { args } of calls) {
        expect(args.where).toMatchObject({
          tenant_id: 'tenant-a',
          AND: [
            expect.anything(),
            {
              OR: [
                { legal_entity_id: null },
                {
                  legal_entity: {
                    tenant_id: 'tenant-a',
                    sites: { some: { id: { in: ['site-a', 'site-b'] } } },
                  },
                },
              ],
            },
          ],
        });
      }
    },
  );
});

describe('document numbers without prefix (AUT-2679)', () => {
  // [type, number column, own prefix]
  const NUMBER_TYPES: ReadonlyArray<[SearchResultType, string, string]> = [
    ['workshop_order', 'order_number', 'WO'],
    ['invoice', 'invoice_number', 'RE'],
    ['estimate', 'estimate_number', 'KV'],
    ['credit_note', 'credit_number', 'GS'],
    ['sales_order', 'order_number', 'SO'],
    ['purchase_invoice', 'invoice_number', 'ER'],
    ['vehicle_sale', 'sale_number', 'VS'],
    ['stock_transfer', 'transfer_number', 'TR'],
    ['inventory_count', 'count_number', 'IV'],
    ['tyre_set', 'number', 'TS'],
    ['appointment', 'order_number', 'WO'],
    ['mechanic_task', 'order_number', 'WO'],
  ];

  async function whereJson(type: SearchResultType, q: string) {
    const { prisma, calls } = createPrismaMock();
    await provider(createSearchProviders(prisma), type).search(ctx(q));
    return calls
      .filter((c) => c.model === PROVIDER_FIXTURES[type].model)
      .map((c) => JSON.stringify(c.args.where));
  }

  it.each(NUMBER_TYPES)(
    '%s: "2026-0106" and "26-0106" search the number column %s',
    async (type, column) => {
      for (const q of ['2026-0106', '26-0106']) {
        const wheres = await whereJson(type, q);
        expect(
          wheres.some((w) => w.includes(`"${column}":{"contains":"${q}"`)),
        ).toBe(true);
      }
    },
  );

  it.each(NUMBER_TYPES)(
    '%s: the short form "%s 106" checks the number start and end',
    async (type, column, prefix) => {
      const wheres = await whereJson(type, `${prefix} 106`);
      expect(
        wheres.some((w) =>
          w.includes(`"${column}":{"startsWith":"${prefix}-","endsWith":"106"`),
        ),
      ).toBe(true);
      if (type !== 'purchase_invoice') {
        expect(
          wheres.some((w) =>
            w.includes(`"${column}":{"equals":"${prefix}-106"`),
          ),
        ).toBe(true);
      }
    },
  );

  it.each(['2026-0106', '26-0106', 'PO 106', 'PO-106'])(
    'purchase_order: "%s" finds the order by its number',
    async (q) => {
      const { prisma } = createPrismaMock({
        purchaseOrder: [
          { id: 'po1', order_number: 'PO-2026-0106', site_id: 'site-a' },
          { id: 'po2', order_number: 'PO-2026-0007', site_id: 'site-a' },
        ],
      });
      const hits = await provider(
        createSearchProviders(prisma),
        'purchase_order',
      ).search(ctx(q));
      expect(hits.map((hit) => hit.id)).toEqual(['po1']);
    },
  );

  it('does not treat phone numbers or plain names as document numbers', async () => {
    for (const q of ['+43 664 1234567', 'Meier']) {
      const wheres = await whereJson('credit_note', q);
      expect(
        wheres.some((w) =>
          /"credit_number":\{"(equals|startsWith|contains|endsWith)"/.test(w),
        ),
      ).toBe(false);
    }
  });

  it('never lets number hits displace a plate hit ("GR 12" is plate- and number-shaped)', async () => {
    const plateHit = {
      id: 'o-plate',
      order_number: 'WO-2026-0001',
      site_id: 'site-a',
      customer: null,
      vehicle: { make: 'VW', model: 'Golf', plate: 'GR 12' },
    };
    const numberHits = Array.from({ length: 8 }, (_, i) => ({
      ...plateHit,
      id: `o-num-${i}`,
      order_number: `GR-2026-00${i}12`,
    }));
    const findMany = jest.fn((args: { where: unknown }) => {
      const where = JSON.stringify(args.where);
      if (where.includes('"contains"')) return Promise.resolve(numberHits);
      if (where.includes('"equals"')) return Promise.resolve([plateHit]);
      return Promise.resolve([]);
    });
    const results = await provider(
      createSearchProviders({ workshopOrder: { findMany } } as never),
      'workshop_order',
    ).search(ctx('GR 12', { limit: 3 }));
    expect(results.map((r) => r.id)).toContain('o-plate');
    expect(results[0].id).toBe('o-plate');
  });
});

function readFrontendSearchRoles(): Record<string, string[]> {
  const filePath = path.join(
    REPO_ROOT,
    'apps/core-web/src/components/global-search/global-search-types.ts',
  );
  const sf = ts.createSourceFile(
    filePath,
    fs.readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const roles: Record<string, string[]> = {};
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(sf) === 'SEARCH_TYPE_ROLES' &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (
          ts.isPropertyAssignment(prop) &&
          ts.isArrayLiteralExpression(prop.initializer)
        ) {
          roles[prop.name.getText(sf).replace(/['"]/g, '')] =
            prop.initializer.elements.map((e) =>
              e.getText(sf).replace(/['"]/g, ''),
            );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return roles;
}

function readFrontendSearchPermissions(): Record<string, string> {
  const source = fs.readFileSync(
    path.join(
      REPO_ROOT,
      'apps/core-web/src/components/global-search/global-search-types.ts',
    ),
    'utf8',
  );
  const table = /const SEARCH_TYPE_PERMISSIONS[^{]*\{([^}]*)\}/.exec(
    source,
  )![1];
  return Object.fromEntries(
    [...table.matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1], m[2]]),
  );
}

describe('search roles follow list read access (AUT-2941)', () => {
  const providers = createSearchProviders({} as never);

  it('maps every provider type to a list operation or an exemption with a reason, never both', () => {
    const mapped = Object.keys(SEARCH_READ_OPERATIONS);
    const exempt = Object.keys(SEARCH_ROLE_EXEMPTIONS);
    expect(mapped.filter((type) => exempt.includes(type))).toEqual([]);
    expect([...mapped, ...exempt].sort()).toEqual(
      providers.map((p) => p.type).sort(),
    );
    for (const reason of Object.values(SEARCH_ROLE_EXEMPTIONS)) {
      expect(reason.length).toBeGreaterThan(10);
    }
  });

  it.each(Object.entries(SEARCH_READ_OPERATIONS))(
    '%s provider has exactly the roles of %s',
    (type, operationKey) => {
      expect(OPERATION_TABLE[operationKey].kind).toBe('protected');
      expect([
        ...provider(providers, type as SearchResultType).allowedRoles,
      ]).toEqual([...listReadRoles(operationKey)]);
    },
  );

  it('lets ACCOUNTING search invoices, credit notes, customers, purchase invoices and vendors', () => {
    for (const type of [
      'invoice',
      'credit_note',
      'customer',
      'purchase_invoice',
      'vendor',
    ] as const) {
      expect(provider(providers, type).allowedRoles).toContain('ACCOUNTING');
    }
  });

  it('keeps record types without a list read right hidden from ACCOUNTING and DEMO where the list denies them', () => {
    for (const type of ['vehicle', 'part', 'appointment'] as const) {
      expect(provider(providers, type).allowedRoles).not.toContain(
        'ACCOUNTING',
      );
    }
    expect(provider(providers, 'estimate').allowedRoles).not.toContain('DEMO');
    expect(provider(providers, 'credit_note').allowedRoles).not.toContain(
      'DEMO',
    );
  });

  it('opens for a custom role exactly the types the web prefix help lists', () => {
    const web = readFrontendSearchPermissions();
    for (const p of providers) {
      const permission = web[p.type];
      expect([
        p.type,
        customRoleMayRead(p.type, new Set([permission])),
      ]).toEqual([p.type, permission !== undefined]);
    }
  });

  it('mirrors every provider allowedRoles in the frontend SEARCH_TYPE_ROLES', () => {
    const frontend = readFrontendSearchRoles();
    for (const p of providers) {
      expect([...(frontend[p.type] ?? [])].sort()).toEqual(
        [...p.allowedRoles].sort(),
      );
    }
  });
});

describe('vehicle hits for typos and owner names (AUT-3640)', () => {
  const golf = {
    id: 'v-golf',
    make: 'VW',
    model: 'Golf',
    plate: 'W-1 A',
    vin: null,
    site_id: null,
    customer: { first_name: 'Anna', last_name: 'Huber', company_name: null },
  };
  const vehicleSearch = async (q: string, role = 'SERVICE_ADVISOR') => {
    const findMany = jest.fn(async (args: { select: object }) =>
      'customer' in args.select ? [golf] : [],
    );
    const hits = await provider(
      createSearchProviders({
        vehicle: { findMany },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'vehicle',
    ).search(ctx(q, { role }));
    const wheres = JSON.stringify(findMany.mock.calls);
    return { hits, wheres };
  };

  it.each(['Golv', 'Hubr'])(
    'WHEN "%s" finds nothing exactly THEN the Golf is a "did you mean" hit',
    async (q) => {
      const { hits, wheres } = await vehicleSearch(q);
      expect(hits).toEqual([
        expect.objectContaining({ id: 'v-golf', fuzzy: true }),
      ]);
      expect(wheres).toContain('"tenant_id":"tenant-a"');
      expect(wheres).toContain('"phonetic_codes"');
    },
  );

  it('WHEN a phone number is typed THEN the owner phone is matched, but not for TECH', async () => {
    expect((await vehicleSearch('0660 1234567')).wheres).toContain(
      '"phone_digits":{"contains":"06601234567"}',
    );
    expect((await vehicleSearch('0660 1234567', 'TECH')).wheres).not.toContain(
      'phone_digits',
    );
  });
});

describe('stock vehicle hits spell like the vehicle list (AUT-3640)', () => {
  it('WHEN "Škoda" is typed THEN the lot query of the active site searches the folded make', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await provider(
      createSearchProviders({
        vehicle: { findMany },
        vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
        customer: { findMany: jest.fn().mockResolvedValue([]) },
        customFieldDefinition: NO_CUSTOM_FIELDS,
      } as never),
      'stock_vehicle',
    ).search(ctx('Škoda'));
    const wheres = findMany.mock.calls.map(([args]) => JSON.stringify(args));
    const folded = wheres.filter((where) =>
      where.includes('"search_key":{"contains":"skoda"}'),
    );
    expect(folded).toHaveLength(1);
    expect(folded[0]).toContain('"tenant_id":"tenant-a"');
    expect(folded[0]).toContain('"site_id":"site-a"');
  });
});
