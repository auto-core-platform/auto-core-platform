import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

export type AllowlistEntry = {
  method: string
  path: string
  reason: string
}

export type RouteCheckViolation = {
  kind: 'unknown-route' | 'unknown-method' | 'stale-allowlist'
  file: string
  line: number
  method: string
  path: string
  message: string
}

export type RouteCheckResult = {
  checkedCalls: number
  allowlistedCalls: number
  violations: RouteCheckViolation[]
}

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

const TARGET_CALL_INIT_ARG_INDEX: Record<string, number | null> = {
  fetchWithAuth: 1,
  fetchJsonWithAuth: 2,
  fetch: 1,
  resolveApiUrl: null,
}

function isExcludedSourceFile(absPath: string, srcDir: string): boolean {
  const rel = path.relative(srcDir, absPath).replace(/\\/g, '/')
  return (
    rel.startsWith('api/generated/') ||
    rel.startsWith('test/') ||
    /\.(test|spec|testUtils)\.(ts|tsx)$/.test(rel)
  )
}

function collectSourceFiles(dir: string, srcDir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full, srcDir))
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      if (!isExcludedSourceFile(full, srcDir)) out.push(full)
    }
  }
  return out.sort()
}

function normalizeRoutePath(rawUrl: string): string | null {
  const withoutQuery = rawUrl.split('?')[0]?.split('#')[0] ?? ''
  if (!withoutQuery.startsWith('/api/') && withoutQuery !== '/api') return null
  const collapsed = withoutQuery.replace(/\/+/g, '/')
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed
}

function splitSegments(routePath: string): string[] {
  return routePath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
}

function isOpenApiParamSegment(seg: string): boolean {
  return seg.startsWith('{') && seg.endsWith('}')
}

function scoreSegmentMatch(callSegs: string[], specSegs: string[]): number | null {
  if (specSegs.length !== callSegs.length) return null
  let literalMatches = 0
  for (let i = 0; i < specSegs.length; i++) {
    const cSeg = callSegs[i]!
    const sSeg = specSegs[i]!
    if (cSeg === sSeg) {
      literalMatches++
    } else if (!isOpenApiParamSegment(sSeg)) {
      return null
    }
  }
  return literalMatches
}

function matchPathAgainstOpenApi(
  callPath: string,
  openApiPaths: Map<string, Set<string>>,
): { matchedPath: string; methods: Set<string> } | null {
  const exact = openApiPaths.get(callPath)
  if (exact) return { matchedPath: callPath, methods: exact }

  const callSegs = splitSegments(callPath)
  let best: { matchedPath: string; methods: Set<string>; score: number } | null = null

  for (const [specPath, methods] of openApiPaths) {
    const score = scoreSegmentMatch(callSegs, splitSegments(specPath))
    if (score !== null && (!best || score > best.score)) {
      best = { matchedPath: specPath, methods, score }
    }
  }
  return best ? { matchedPath: best.matchedPath, methods: best.methods } : null
}

function normalizeForAllowlistCompare(routePath: string): string {
  return splitSegments(routePath)
    .map((seg) => (isOpenApiParamSegment(seg) ? '{param}' : seg))
    .join('/')
}

function matchesAllowlistPath(callPath: string, allowPath: string): boolean {
  return normalizeForAllowlistCompare(callPath) === normalizeForAllowlistCompare(allowPath)
}

function stringLiteralUnionValues(type: ts.Type): string[] | null {
  if (type.isStringLiteral()) return [type.value]
  if (!type.isUnion() || type.types.length === 0) return null
  const values: string[] = []
  for (const member of type.types) {
    if (!member.isStringLiteral()) return null
    values.push(member.value)
  }
  return values
}

function cartesianConcat(prefixes: string[], suffixes: string[]): string[] {
  const out: string[] = []
  for (const prefix of prefixes) {
    for (const suffix of suffixes) out.push(`${prefix}${suffix}`)
  }
  return out
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function resolveTemplateExpression(
  expr: ts.TemplateExpression,
  checker: ts.TypeChecker,
  visited: Set<ts.Node>,
): string[] {
  let candidates = [expr.head.text]
  for (const span of expr.templateSpans) {
    const spanValues = resolveExpressionStrings(span.expression, checker, true, visited)
    candidates = cartesianConcat(candidates, spanValues.length > 0 ? spanValues : ['{param}'])
    if (span.literal.text) {
      candidates = candidates.map((c) => `${c}${span.literal.text}`)
    }
  }
  return candidates
}

function resolveIdentifierStrings(
  expr: ts.Identifier,
  checker: ts.TypeChecker,
  inTemplateSpan: boolean,
  visited: Set<ts.Node>,
): string[] | null {
  const decl = checker.getSymbolAtLocation(expr)?.valueDeclaration
  if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
    const resolved = resolveExpressionStrings(decl.initializer, checker, inTemplateSpan, visited)
    if (resolved.length > 0) return resolved
  }
  return null
}

function resolveCallExpressionStrings(
  expr: ts.CallExpression,
  checker: ts.TypeChecker,
  inTemplateSpan: boolean,
  visited: Set<ts.Node>,
): string[] {
  const calleeName = ts.isIdentifier(expr.expression) ? expr.expression.text : null
  const isUrlPassthrough = calleeName === 'buildDataTableUrl' || calleeName === 'resolveApiUrl'
  if (isUrlPassthrough && expr.arguments.length > 0) {
    return resolveExpressionStrings(expr.arguments[0]!, checker, inTemplateSpan, visited)
  }
  return inTemplateSpan ? ['{param}'] : []
}

function resolveConditionalStrings(
  expr: ts.ConditionalExpression,
  checker: ts.TypeChecker,
  inTemplateSpan: boolean,
  visited: Set<ts.Node>,
): string[] {
  return [
    ...resolveExpressionStrings(expr.whenTrue, checker, inTemplateSpan, new Set(visited)),
    ...resolveExpressionStrings(expr.whenFalse, checker, inTemplateSpan, new Set(visited)),
  ]
}

function resolveBinaryStrings(
  expr: ts.BinaryExpression,
  checker: ts.TypeChecker,
  inTemplateSpan: boolean,
  visited: Set<ts.Node>,
): string[] {
  if (expr.operatorToken.kind !== ts.SyntaxKind.PlusToken) return []
  const left = resolveExpressionStrings(expr.left, checker, inTemplateSpan, new Set(visited))
  const right = resolveExpressionStrings(expr.right, checker, true, new Set(visited))
  return left.length > 0 && right.length > 0 ? cartesianConcat(left, right) : []
}

function resolveExpressionStrings(
  rawExpr: ts.Expression,
  checker: ts.TypeChecker,
  inTemplateSpan: boolean,
  visited = new Set<ts.Node>(),
): string[] {
  const expr = unwrapExpression(rawExpr)
  if (visited.has(expr)) return inTemplateSpan ? ['{param}'] : []
  visited.add(expr)

  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr.text]
  if (ts.isTemplateExpression(expr)) return resolveTemplateExpression(expr, checker, visited)
  if (ts.isConditionalExpression(expr)) return resolveConditionalStrings(expr, checker, inTemplateSpan, visited)
  if (ts.isBinaryExpression(expr)) return resolveBinaryStrings(expr, checker, inTemplateSpan, visited)
  if (ts.isCallExpression(expr)) return resolveCallExpressionStrings(expr, checker, inTemplateSpan, visited)
  if (ts.isIdentifier(expr)) {
    const resolved = resolveIdentifierStrings(expr, checker, inTemplateSpan, visited)
    if (resolved) return resolved
  }

  const unionValues = stringLiteralUnionValues(checker.getTypeAtLocation(expr))
  return unionValues ?? (inTemplateSpan ? ['{param}'] : [])
}

function getFunctionBody(decl: ts.Declaration | undefined): ts.ConciseBody | undefined {
  if (!decl) return undefined
  if (ts.isFunctionDeclaration(decl) || ts.isFunctionExpression(decl) || ts.isArrowFunction(decl)) {
    return decl.body
  }
  if (ts.isVariableDeclaration(decl) && decl.initializer) {
    if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) {
      return decl.initializer.body
    }
  }
  return undefined
}

function resolveFunctionReturnMethods(
  decl: ts.Declaration | undefined,
  checker: ts.TypeChecker,
  visited: Set<ts.Node>,
): string[] {
  const body = getFunctionBody(decl)
  if (!body) return ['GET']
  if (!ts.isBlock(body)) return resolveHttpMethods(body, checker, visited)

  const methods = new Set<string>()
  const walk = (node: ts.Node) => {
    if (ts.isReturnStatement(node) && node.expression) {
      for (const m of resolveHttpMethods(node.expression, checker, visited)) methods.add(m)
      return
    }
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, walk)
  }
  ts.forEachChild(body, walk)
  return methods.size > 0 ? Array.from(methods) : ['GET']
}

function readMethodPropertyExpr(obj: ts.ObjectLiteralExpression): ts.Expression | undefined {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'method') {
      return prop.initializer
    }
    if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'method') {
      return prop.name
    }
  }
  return undefined
}

function resolveObjectLiteralMethods(
  initExpr: ts.ObjectLiteralExpression,
  checker: ts.TypeChecker,
): string[] {
  const methodExpr = readMethodPropertyExpr(initExpr)
  if (!methodExpr) return ['GET']
  const values = resolveExpressionStrings(methodExpr, checker, false)
    .map((v) => v.toUpperCase())
    .filter((v) => HTTP_METHODS.has(v))
  return values.length > 0 ? values : ['GET']
}

function resolveIdentifierMethods(
  initExpr: ts.Identifier,
  checker: ts.TypeChecker,
  visited: Set<ts.Node>,
): string[] {
  const decl = checker.getSymbolAtLocation(initExpr)?.valueDeclaration
  if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
    return resolveHttpMethods(decl.initializer, checker, visited)
  }
  return ['GET']
}

function resolveHttpMethods(
  rawInit: ts.Expression | undefined,
  checker: ts.TypeChecker,
  visited = new Set<ts.Node>(),
): string[] {
  if (!rawInit) return ['GET']
  const initExpr = unwrapExpression(rawInit)
  if (visited.has(initExpr)) return ['GET']
  visited.add(initExpr)

  if (ts.isConditionalExpression(initExpr)) {
    return Array.from(
      new Set([
        ...resolveHttpMethods(initExpr.whenTrue, checker, new Set(visited)),
        ...resolveHttpMethods(initExpr.whenFalse, checker, new Set(visited)),
      ]),
    )
  }
  if (ts.isCallExpression(initExpr) && ts.isIdentifier(initExpr.expression)) {
    const decl = checker.getSymbolAtLocation(initExpr.expression)?.valueDeclaration
    return resolveFunctionReturnMethods(decl, checker, visited)
  }
  if (ts.isIdentifier(initExpr)) return resolveIdentifierMethods(initExpr, checker, visited)
  if (ts.isObjectLiteralExpression(initExpr)) return resolveObjectLiteralMethods(initExpr, checker)
  return ['GET']
}

function loadOpenApiPaths(openApiPath: string): Map<string, Set<string>> {
  const raw = JSON.parse(fs.readFileSync(openApiPath, 'utf8')) as {
    paths?: Record<string, Record<string, unknown>>
  }
  const map = new Map<string, Set<string>>()
  for (const [specPath, operations] of Object.entries(raw.paths ?? {})) {
    const methods = new Set(
      Object.keys(operations)
        .map((k) => k.toUpperCase())
        .filter((k) => HTTP_METHODS.has(k)),
    )
    map.set(specPath, methods)
  }
  return map
}

function loadAllowlist(allowlistPath?: string): AllowlistEntry[] {
  if (!allowlistPath || !fs.existsSync(allowlistPath)) return []
  const parsed = JSON.parse(fs.readFileSync(allowlistPath, 'utf8')) as {
    entries?: AllowlistEntry[]
  }
  return parsed.entries ?? []
}

function checkStaleAllowlist(
  allowlist: AllowlistEntry[],
  openApiPaths: Map<string, Set<string>>,
  allowlistFile: string,
): RouteCheckViolation[] {
  const violations: RouteCheckViolation[] = []
  for (const entry of allowlist) {
    const method = entry.method.toUpperCase()
    const normalized = normalizeForAllowlistCompare(entry.path)
    const specMatch = matchPathAgainstOpenApi(`/${normalized}`, openApiPaths)
    if (specMatch?.methods.has(method)) {
      violations.push({
        kind: 'stale-allowlist',
        file: allowlistFile,
        line: 1,
        method,
        path: entry.path,
        message: `Stale allowlist entry: ${method} ${entry.path} now exists in OpenAPI spec (${specMatch.matchedPath})`,
      })
    }
  }
  return violations
}

function verifySingleCallTarget(params: {
  relFile: string
  line: number
  routePath: string
  method: string
  openApiPaths: Map<string, Set<string>>
  allowlist: AllowlistEntry[]
}): { allowlisted: boolean; violation?: RouteCheckViolation } {
  const { relFile, line, routePath, method, openApiPaths, allowlist } = params
  const specMatch = matchPathAgainstOpenApi(routePath, openApiPaths)
  if (specMatch?.methods.has(method)) {
    return { allowlisted: false }
  }

  const isAllowlisted = allowlist.some(
    (entry) =>
      entry.method.toUpperCase() === method &&
      matchesAllowlistPath(routePath, entry.path) &&
      entry.reason.trim().length > 0,
  )
  if (isAllowlisted) {
    return { allowlisted: true }
  }

  if (!specMatch) {
    return {
      allowlisted: false,
      violation: {
        kind: 'unknown-route',
        file: relFile,
        line,
        method,
        path: routePath,
        message: `${relFile}:${line} calls unknown API route ${method} ${routePath}`,
      },
    }
  }

  return {
    allowlisted: false,
    violation: {
      kind: 'unknown-method',
      file: relFile,
      line,
      method,
      path: routePath,
      message: `${relFile}:${line} calls unsupported method ${method} on ${specMatch.matchedPath} (allowed: ${Array.from(specMatch.methods).join(', ')})`,
    },
  }
}

type CheckContext = {
  srcDir: string
  checker: ts.TypeChecker
  openApiPaths: Map<string, Set<string>>
  allowlist: AllowlistEntry[]
  state: RouteCheckResult
}

function recordRouteChecks(
  ctx: CheckContext,
  relFile: string,
  line: number,
  paths: string[],
  methods: string[],
): void {
  for (const routePath of paths) {
    for (const method of methods) {
      ctx.state.checkedCalls++
      const outcome = verifySingleCallTarget({
        relFile,
        line,
        routePath,
        method,
        openApiPaths: ctx.openApiPaths,
        allowlist: ctx.allowlist,
      })
      if (outcome.allowlisted) ctx.state.allowlistedCalls++
      if (outcome.violation) ctx.state.violations.push(outcome.violation)
    }
  }
}

function inspectCallExpression(
  node: ts.CallExpression,
  sourceFile: ts.SourceFile,
  ctx: CheckContext,
): void {
  if (!ts.isIdentifier(node.expression) || node.arguments.length === 0) return
  const calleeName = node.expression.text
  if (!(calleeName in TARGET_CALL_INIT_ARG_INDEX)) return

  const urlCandidates = resolveExpressionStrings(node.arguments[0]!, ctx.checker, false)
  const normalizedPaths = Array.from(
    new Set(urlCandidates.map(normalizeRoutePath).filter((p): p is string => p !== null)),
  )
  if (normalizedPaths.length === 0) return

  const initIndex = TARGET_CALL_INIT_ARG_INDEX[calleeName]!
  const initArg = initIndex !== null ? node.arguments[initIndex] : undefined
  const methods = resolveHttpMethods(initArg, ctx.checker)
  const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
  const relFile = path.relative(path.dirname(ctx.srcDir), sourceFile.fileName).replace(/\\/g, '/')

  recordRouteChecks(ctx, relFile, line + 1, normalizedPaths, methods)
}

export function checkApiRoutes(options: {
  srcDir: string
  openApiPath: string
  allowlistPath?: string
}): RouteCheckResult {
  const openApiPaths = loadOpenApiPaths(options.openApiPath)
  const allowlist = loadAllowlist(options.allowlistPath)
  const files = collectSourceFiles(options.srcDir, options.srcDir)

  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    allowJs: true,
    skipLibCheck: true,
    noLib: true,
  })

  const ctx: CheckContext = {
    srcDir: options.srcDir,
    checker: program.getTypeChecker(),
    openApiPaths,
    allowlist,
    state: {
      checkedCalls: 0,
      allowlistedCalls: 0,
      violations: checkStaleAllowlist(
        allowlist,
        openApiPaths,
        options.allowlistPath ?? 'api-routes.allowlist.json',
      ),
    },
  }

  for (const file of files) {
    const sourceFile = program.getSourceFile(file)
    if (!sourceFile) continue
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) inspectCallExpression(node, sourceFile, ctx)
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }

  return ctx.state
}

function main() {
  const coreWebDir = path.resolve(import.meta.dirname, '..')
  const result = checkApiRoutes({
    srcDir: path.join(coreWebDir, 'src'),
    openApiPath: path.resolve(coreWebDir, '../core-api/openapi/openapi.json'),
    allowlistPath: path.join(coreWebDir, 'scripts/api-routes.allowlist.json'),
  })

  if (result.violations.length > 0) {
    console.error(`API route contract check failed (${result.violations.length} violation(s)):`)
    for (const v of result.violations) {
      console.error(`  - ${v.message}`)
    }
    process.exit(1)
  }

  console.log(
    `API route contract check passed (${result.checkedCalls} calls checked, ${result.allowlistedCalls} allowlisted).`,
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main()
}
