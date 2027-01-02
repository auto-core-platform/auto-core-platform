import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const ROLES = new Set([
  'OWNER',
  'ADMIN',
  'TECH',
  'SALES',
  'DEMO',
  'ACCOUNTING',
]);
const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

// Expand the scope as each backend module replaces its legacy authorization.
const MIGRATED_SOURCES = [
  'auth/jwt-auth.guard.ts',
  'dashboard-realtime',
  'domain-event-consumer',
  'domain-event-store',
  'mcp/mcp.controller.ts',
  'mcp/mcp-session.service.ts',
  'mechanic',
  'public-api/api-keys/tenant-api-key.service.ts',
  'settings/catalog-provider-settings.controller.ts',
  'voice-translation',
];

function visitTree(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => visitTree(child, visit));
}

function isRoleReference(node: ts.Expression): boolean {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  ) {
    return isRoleReference(node.left);
  }
  const identifier = ts.isPropertyAccessExpression(node) ? node.name : node;
  return (
    ts.isIdentifier(identifier) &&
    /^(?:role|[a-zA-Z]+Role)$/.test(identifier.text)
  );
}

function isRoleEnumMember(
  node: ts.Expression,
  enumNames: ReadonlySet<string>,
): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    enumNames.has(node.expression.text) &&
    ROLES.has(node.name.text)
  );
}

function isRoleValue(
  node: ts.Expression,
  enumNames: ReadonlySet<string>,
): boolean {
  return ts.isStringLiteralLike(node)
    ? ROLES.has(node.text)
    : isRoleEnumMember(node, enumNames);
}

function isRoleList(
  node: ts.Expression,
  enumNames: ReadonlySet<string>,
): boolean {
  if (
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isParenthesizedExpression(node)
  ) {
    return isRoleList(node.expression, enumNames);
  }
  if (
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'Set'
  ) {
    const values = node.arguments?.[0];
    return values !== undefined && isRoleList(values, enumNames);
  }
  return (
    ts.isArrayLiteralExpression(node) &&
    node.elements.some((value) => isRoleValue(value, enumNames))
  );
}

function comparesRole(
  node: ts.BinaryExpression,
  enumNames: ReadonlySet<string>,
): boolean {
  const { left, right, operatorToken } = node;
  return (
    EQUALITY.has(operatorToken.kind) &&
    (isRoleEnumMember(left, enumNames) ||
      isRoleEnumMember(right, enumNames) ||
      (isRoleReference(left) && isRoleValue(right, enumNames)) ||
      (isRoleReference(right) && isRoleValue(left, enumNames)))
  );
}

function checksRoleList(
  node: ts.CallExpression,
  enumNames: ReadonlySet<string>,
  lists: ReadonlySet<string>,
): boolean {
  const member = node.arguments[0];
  const callee = node.expression;
  if (
    !member ||
    !isRoleReference(member) ||
    !ts.isPropertyAccessExpression(callee)
  )
    return false;
  if (callee.name.text !== 'has' && callee.name.text !== 'includes')
    return false;
  const receiver = callee.expression;
  return ts.isIdentifier(receiver)
    ? lists.has(receiver.text)
    : isRoleList(receiver, enumNames);
}

function findLegacyRoleComparisons(source: string): number[] {
  const tree = ts.createSourceFile(
    'source.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const enumNames = new Set(['TenantMemberRole']);
  const declarations: ts.VariableDeclaration[] = [];
  visitTree(tree, (node) => {
    if (
      ts.isImportSpecifier(node) &&
      node.propertyName?.text === 'TenantMemberRole'
    )
      enumNames.add(node.name.text);
    if (ts.isVariableDeclaration(node)) declarations.push(node);
  });
  const roleLists = new Set<string>();
  for (const { name, initializer } of declarations) {
    if (
      ts.isIdentifier(name) &&
      initializer &&
      isRoleList(initializer, enumNames)
    )
      roleLists.add(name.text);
  }

  const lines: number[] = [];
  visitTree(tree, (node) => {
    if (
      (ts.isBinaryExpression(node) && comparesRole(node, enumNames)) ||
      (ts.isCallExpression(node) &&
        checksRoleList(node, enumNames, roleLists)) ||
      (ts.isSwitchStatement(node) &&
        isRoleReference(node.expression) &&
        node.caseBlock.clauses.some(
          (clause) =>
            ts.isCaseClause(clause) &&
            isRoleValue(clause.expression, enumNames),
        ))
    ) {
      lines.push(
        tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1,
      );
    }
  });
  return lines;
}

function sourceFiles(path: string): string[] {
  if (statSync(path).isFile()) return [path];
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.ts') &&
        !/\.spec(?:\.support)?\.ts$/.test(entry.name),
    )
    .map((entry) => join(entry.parentPath, entry.name));
}

describe('backend legacy tenant role comparisons', () => {
  it('flags direct comparisons to legacy role strings and enum members', () => {
    expect(
      findLegacyRoleComparisons(
        [
          "if (session.role === 'ADMIN') allow();",
          'if (TenantMemberRole.ADMIN !== session.role) deny();',
          "if (['OWNER', 'ADMIN'].includes(session.role)) allow();",
          "const ADMIN_ROLES = new Set(['OWNER', 'ADMIN']);",
          "if (ADMIN_ROLES.has(role ?? '')) allow();",
          "switch (role) { case 'ADMIN': allow(); }",
        ].join('\n'),
      ),
    ).toEqual([1, 2, 3, 5, 6]);
  });

  it('allows role values in DTOs and domain-specific role enums', () => {
    expect(
      findLegacyRoleComparisons(
        [
          'const dto = { role: TenantMemberRole.ADMIN };',
          'const isVehicleOwner = party.role === VehiclePartyRole.OWNER;',
          "const isDemoVehicle = vehicle.inventory_role === 'DEMO';",
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('fails CI on legacy role authorization in migrated backend code', () => {
    const root = join(import.meta.dirname, '..');
    const violations = MIGRATED_SOURCES.flatMap((source) =>
      sourceFiles(join(root, source)),
    ).flatMap((file) =>
      findLegacyRoleComparisons(readFileSync(file, 'utf8')).map(
        (line) =>
          `${relative(root, file)}:${line} — use a permission instead of a tenant role comparison`,
      ),
    );
    expect(violations).toEqual([]);
  });
});

/**
 * AUT-869: the legacy `TenantMember.role` column is no source of authorization. No query may select or filter
 * it: not on `tenantMember`, not through a `memberships` or `tenantMember` relation, not in a member select.
 */
const LEGACY_COLUMN_READERS: Readonly<Record<string, string>> = {
  'auth/scope-epoch-access-writes.ts': 'returns the row it has just written',
  'permissions/shadow-backfill.ts': 'maps the column to assignments once',
  'permissions/shadow-reconciliation.ts': 'parity report',
  'permissions/shadow-roles.ts': 'mirrors a writer input into assignments',
  'platform-admin/platform-admin.service.ts': 'lists the stored role',
  'prisma/ui-audit-seed/ui-audit-context.ts': 'seed tooling, no request path',
  'site/site-membership.service.ts': 'shows the stored role in a response',
};

const MEMBER_RELATIONS = new Set(['memberships', 'tenantMember']);
/** Keys below a member query that write, or that lead to another table with its own `role`. */
const NOT_THE_MEMBER_ROW = new Set([
  'create',
  'data',
  'employee',
  'employees',
  'platformAdmin',
  'roleAssignments',
  'update',
  'user',
]);

function propertyName(node: ts.ObjectLiteralElementLike): string | null {
  const name = node.name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteral(name))
    ? name.text
    : null;
}

function isMemberQuery(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isPropertyAccessExpression(node.expression.expression) &&
    node.expression.expression.name.text === 'tenantMember'
  );
}

/** Lines that read `.role` from a variable holding a `tenantMember` query result of the same file. */
function rowPropertyReads(tree: ts.SourceFile): ts.Node[] {
  const rows = new Set<string>();
  const reads: ts.Node[] = [];
  visitTree(tree, (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isAwaitExpression(node.initializer) &&
      isMemberQuery(node.initializer.expression)
    ) {
      rows.add(node.name.getText(tree));
    } else if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'role' &&
      rows.has(node.expression.getText(tree))
    ) {
      reads.push(node);
    }
  });
  return reads;
}

/**
 * The roots of a member read: a `tenantMember` query, a member relation, or a member select constant, with the
 * same-file constants they use as `select` or `include`. A syntax scan: a row handed to another function is
 * not followed.
 */
function memberReadRoots(tree: ts.SourceFile): ts.Node[] {
  const roots: ts.Node[] = [];
  visitTree(tree, (node) => {
    if (isMemberQuery(node)) {
      roots.push(...node.arguments);
    } else if (
      ts.isPropertyAssignment(node) &&
      MEMBER_RELATIONS.has(propertyName(node) ?? '') &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      roots.push(node.initializer);
    } else if (
      (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) &&
      /member(ship)?\w*select/i.test(node.name?.getText(tree) ?? '')
    ) {
      roots.push(node);
    }
  });
  const constants = new Map<string, ts.Node>();
  visitTree(tree, (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      constants.set(node.name.getText(tree), node.initializer);
    }
  });
  const used = new Set<ts.Node>();
  const follow = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      /^(select|include)$/.test(propertyName(node) ?? '') &&
      ts.isIdentifier(node.initializer)
    ) {
      const constant = constants.get(node.initializer.text);
      if (constant) used.add(constant);
    }
    node.forEachChild(follow);
  };
  roots.forEach(follow);
  return [...roots, ...used];
}

function findLegacyColumnReads(source: string): number[] {
  const tree = ts.createSourceFile(
    'source.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const lines = new Set<number>();
  const addLine = (node: ts.Node): void => {
    lines.add(tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1);
  };
  const search = (node: ts.Node): void => {
    if (
      (ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node)) &&
      ts.isObjectLiteralExpression(node.parent)
    ) {
      const name = propertyName(node);
      if (name && NOT_THE_MEMBER_ROW.has(name)) return;
      if (name === 'role') addLine(node);
    }
    node.forEachChild(search);
  };
  memberReadRoots(tree).forEach(search);
  rowPropertyReads(tree).forEach(addLine);
  return [...lines].sort((a, b) => a - b);
}

describe('legacy role column (AUT-869)', () => {
  it('flags selecting or filtering the column, and no write of it', () => {
    expect(
      findLegacyColumnReads(
        [
          'db.tenantMember.findFirst({ select: { role: true } });',
          "tx.tenantMember.count({ where: { role: 'OWNER' } });",
          'db.user.findFirst({ select: { memberships: { select: { role: true } } } });',
          'db.siteMembership.findMany({ where: { tenantMember: { role } } });',
          'const memberSelect = { id: true, role: true };',
          'db.tenantMember.create({ data: { role } });',
          'db.tenantMember.upsert({ where, update: {}, create: { role } });',
          'db.tenantMember.findMany({ select: { user: { select: { employees: { where: { role: 1 } } } } } });',
          'db.employee.findMany({ where: { role: 1 } });',
          'const COLUMNS = { role: true }; db.tenantMember.findMany({ select: COLUMNS });',
          'const row = await db.tenantMember.findFirst({ where }); row.role;',
        ].join('\n'),
      ),
    ).toEqual([1, 2, 3, 4, 5, 10, 11]);
  });

  it('fails CI on a production read of the column outside the listed readers', () => {
    const root = join(import.meta.dirname, '..');
    const readers = sourceFiles(root).flatMap((file) =>
      findLegacyColumnReads(readFileSync(file, 'utf8')).map((line) => ({
        file: relative(root, file),
        line,
      })),
    );

    expect(
      readers
        .filter(({ file }) => !Object.hasOwn(LEGACY_COLUMN_READERS, file))
        .map(
          ({ file, line }) =>
            `${file}:${line} — read roles from flags and assignments (member-roles.ts)`,
        ),
    ).toEqual([]);
    // Drop an entry once its file no longer reads the column.
    expect(
      Object.keys(LEGACY_COLUMN_READERS).filter(
        (file) => !readers.some((reader) => reader.file === file),
      ),
    ).toEqual([]);
  }, 60_000);
});
