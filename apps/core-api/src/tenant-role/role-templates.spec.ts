import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ApiRootModule } from '../api-root.module.js';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import {
  isPermissionId,
  type PermissionId,
} from '../permissions/permission-catalogue.js';
import {
  isOperationAllowed,
  legacyAccess,
} from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import {
  newTemplatePermissions,
  ROLE_TEMPLATE_KEYS,
  ROLE_TEMPLATES,
} from './role-templates.js';

const SPEC = resolve(
  process.cwd(),
  '../../docs/internal/02-Feature-Specs/Platform/role-templates.md',
);

/** The rows of the rights table: `| `id` | x | | … |`, columns in the order of `ROLE_TEMPLATE_KEYS`. */
function documentedTemplates(): Record<string, string[]> {
  const documented = Object.fromEntries(
    ROLE_TEMPLATE_KEYS.map((key) => [key, [] as string[]]),
  );
  for (const line of readFileSync(SPEC, 'utf8').split('\n')) {
    const row = /^\| `([a-z0-9_.]+)` \|(.*)\|$/.exec(line.trim());
    if (!row) continue;
    const cells = row[2].split('|').slice(1);
    ROLE_TEMPLATE_KEYS.forEach((key, index) => {
      if (cells[index]?.trim() === 'x') documented[key].push(row[1]);
    });
  }
  return documented;
}

/** Rights that manage roles, members or company settings; only these reads of that kind are allowed. */
const COMPANY_RIGHTS =
  /^(role|member|tenant|api_key|site|legal_entity|settings|document_branding|import|notification|agent)\.|\.(settings\.(update|manage)|definition\.manage|holiday\.manage)$|^(bay\.(create|update|delete)|labor\..*\.manage|workshop\.settings\.update|hr\.leave_balance\.update|hr\.schedule\.|employee\.(create|update|delete))/;
const ALLOWED_COMPANY_READS: readonly string[] = [
  'site.read',
  'legal_entity.read',
  'legal_entity.summary.read',
];

/**
 * Non-GET operations a read-only member reaches, each with the reason it changes no business data. A new entry
 * needs the same reason; a real write does not belong in the management template.
 */
const MANAGEMENT_NON_GET: Readonly<Record<string, string>> = {
  'SearchController.stream':
    'global search; a POST only to keep terms out of URLs',
  'WarrantyClaimController.requestPdf': 'prints an existing claim',
};

describe('ready-made roles (AUT-4919)', () => {
  it.each(ROLE_TEMPLATE_KEYS)(
    '%s holds only rights an admin can grant',
    (key) => {
      const ids = ROLE_TEMPLATES[key];
      const admin = legacyAccess('ADMIN').permissions;
      const owner = legacyAccess('OWNER').permissions;

      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.filter((id) => !isPermissionId(id))).toEqual([]);
      expect(ids.filter((id) => !admin.has(id))).toEqual([]);
      expect(ids.filter((id) => !owner.has(id))).toEqual([]);
      expect(ids.filter((id) => id.startsWith('mechanic.'))).toEqual([]);
    },
  );

  it.each(ROLE_TEMPLATE_KEYS)(
    '%s has no right for roles, members or company settings',
    (key) => {
      expect(
        ROLE_TEMPLATES[key].filter(
          (id) =>
            COMPANY_RIGHTS.test(id) && !ALLOWED_COMPANY_READS.includes(id),
        ),
      ).toEqual([]);
    },
  );

  it('parts staff cannot sell or buy a car, and car sales cannot correct stock', () => {
    expect(ROLE_TEMPLATES.PARTS.filter((id) => /^vehicle_/.test(id))).toEqual(
      [],
    );
    expect(
      ROLE_TEMPLATES.CAR_SALES.filter((id) =>
        /^(stock|vehicle_purchase)\./.test(id),
      ),
    ).toEqual([]);
  });

  it('management changes nothing: no write route opens for its rights', () => {
    const access = {
      role: null,
      permissions: new Set<PermissionId>(ROLE_TEMPLATES.MANAGEMENT),
    };
    const open = listRegisteredRoutes(ApiRootModule)
      .filter((route) => route.method !== 'GET')
      .filter((route) => {
        const operation = OPERATION_TABLE[route.id];
        return (
          operation?.kind === 'protected' &&
          isOperationAllowed(operation, access, route)
        );
      })
      .map((route) => route.id);

    expect([...new Set(open)].sort()).toEqual(
      Object.keys(MANAGEMENT_NON_GET).sort(),
    );
  });

  it('is written down in the specification, right for right', () => {
    const documented = documentedTemplates();

    for (const key of ROLE_TEMPLATE_KEYS) {
      expect({ key, ids: documented[key].sort() }).toEqual({
        key,
        ids: [...ROLE_TEMPLATES[key]].sort(),
      });
    }
  });

  describe('new rights of a template', () => {
    const [first, second, third] = ROLE_TEMPLATES.PARTS;
    const rest = ROLE_TEMPLATES.PARTS.slice(3);

    it('are those the template gained since the copy and the role does not hold', () => {
      expect(
        newTemplatePermissions({
          template_key: 'PARTS',
          template_permission_ids: [first, ...rest],
          permission_ids: [second],
        }),
      ).toEqual([third]);
    });

    it('are not those the dealer left out of the copy', () => {
      expect(
        newTemplatePermissions({
          template_key: 'PARTS',
          template_permission_ids: ROLE_TEMPLATES.PARTS,
          permission_ids: [],
        }),
      ).toEqual([]);
    });

    it.each([null, 'RETIRED_TEMPLATE'])(
      'are none for a role of no known template (%s)',
      (templateKey) => {
        expect(
          newTemplatePermissions({
            template_key: templateKey,
            template_permission_ids: [],
            permission_ids: [],
          }),
        ).toEqual([]);
      },
    );
  });
});
