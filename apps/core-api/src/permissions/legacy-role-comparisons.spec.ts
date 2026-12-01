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
  'mcp/mcp-session.service.wave2.ts',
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
