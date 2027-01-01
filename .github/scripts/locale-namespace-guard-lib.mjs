import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

/**
 * Finds core-api code that reads given locale namespaces (`locales/<language>/<namespace>.json`).
 *
 * Words like 'common' or 'sales' are everywhere, so only files that work with the locales directory are checked, plus the
 * files that directly import one of them (a helper may take the file name or namespace as a parameter):
 * 1. File name: `'common.json'`, `'de/common.json'`, `../../locales/de/common.json`, `${NAMESPACE}.json` with a local constant.
 * 2. Computed file name (`${namespace}.json` with a parameter, `{{ns}}.json`): every string in the file or its importers
 *    that is exactly a namespace counts, and so do strings in constants that the file imports.
 * 3. Directory listing (`readdirSync(localesRoot)`): reads every namespace.
 * Not covered: a name that passes through more than one import (also a barrel file), and names used as object keys.
 */

const SOURCE_FILE = /\.[mc]?[jt]sx?$/
const PLACEHOLDER = '\u0000'
const COMPUTED_JSON_NAME = new RegExp(`(?:^|${PLACEHOLDER}|\\}\\})\\.json$`)
const DIRECTORY_READERS = /^(?:readdir|opendir|glob)(?:Sync)?$/

/** @returns {string[]} absolute paths */
function listSourceFiles(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && SOURCE_FILE.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.split(path.sep).includes('node_modules'))
}

function visit(node, callback) {
  callback(node)
  ts.forEachChild(node, (child) => visit(child, callback))
}

function collectNodes(root, predicate) {
  const found = []
  visit(root, (node) => {
    if (predicate(node)) found.push(node)
  })
  return found
}

/** Initializers of the file's own `const` names, to resolve `${NAMESPACE}.json` and `readdirSync(root)`. */
function constInitializers(source) {
  const declarations = collectNodes(source, (node) => ts.isVariableDeclaration(node))
  return new Map(
    declarations
      .filter((node) => ts.isIdentifier(node.name) && node.initializer)
      .map((node) => [node.name.text, node.initializer]),
  )
}

function unwrap(node) {
  return ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)
    ? unwrap(node.expression)
    : node
}

/** Static text of a string expression; unknown parts become the placeholder. */
function staticText(expression, constants, depth = 0) {
  const node = unwrap(expression)
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isTemplateExpression(node)) {
    const spans = node.templateSpans.map((span) => staticText(span.expression, constants, depth) + span.literal.text)
    return node.head.text + spans.join('')
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return staticText(node.left, constants, depth) + staticText(node.right, constants, depth)
  }
  if (ts.isIdentifier(node) && constants.has(node.text) && depth < 5) {
    return staticText(constants.get(node.text), constants, depth + 1)
  }
  return PLACEHOLDER
}

function isPartOfLargerString(node) {
  const { parent } = node
  return ts.isTemplateSpan(parent) || (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken)
}

function isStringExpression(node) {
  return (
    (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isBinaryExpression(node)) &&
    !isPartOfLargerString(node)
  )
}

function plainStrings(root) {
  return collectNodes(root, (node) => ts.isStringLiteralLike(node))
}

/** True when a path expression, with local constants resolved, contains the locales directory. */
function pathMentionsLocales(node, constants, depth = 0) {
  // `existsSync('locales') ? a : b` yields a or b, not the tested path.
  if (ts.isConditionalExpression(node)) {
    return [node.whenTrue, node.whenFalse].some((branch) => pathMentionsLocales(branch, constants, depth))
  }
  if (typeof node.text === 'string' && /locales/i.test(node.text)) return true
  if (ts.isIdentifier(node) && constants.has(node.text) && depth < 5) {
    return pathMentionsLocales(constants.get(node.text), constants, depth + 1)
  }
  return ts.forEachChild(node, (child) => pathMentionsLocales(child, constants, depth)) ?? false
}

/** `readdirSync(localesRoot)`, `fs.promises.readdir(join(root, 'de'))` and the like. */
function listsLocales(node, constants) {
  if (!ts.isCallExpression(node)) return false
  const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression
  return (
    ts.isIdentifier(callee) &&
    DIRECTORY_READERS.test(callee.text) &&
    node.arguments.some((argument) => pathMentionsLocales(argument, constants))
  )
}

function relativeImports(source, fileName) {
  return source.statements
    .filter((node) => ts.isImportDeclaration(node) && node.moduleSpecifier.text.startsWith('.'))
    .map((node) => {
      const bindings = node.importClause?.namedBindings
      return {
        file: path.resolve(path.dirname(fileName), node.moduleSpecifier.text),
        names: bindings && ts.isNamedImports(bindings) ? bindings.elements.map((item) => (item.propertyName ?? item.name).text) : [],
      }
    })
}

function resolveSource(file, sources) {
  const base = file.replace(/\.([mc]?)js$/, '')
  return [file, `${base}.ts`, `${base}.mts`, `${base}.cts`, `${file}.ts`, path.join(file, 'index.ts')].find((name) => sources.has(name))
}

/** Parses on demand: most core-api files never mention locales. */
function createParser(sources) {
  const parsed = new Map()
  return (fileName) => {
    if (!parsed.has(fileName)) {
      parsed.set(fileName, ts.createSourceFile(fileName, sources.get(fileName), ts.ScriptTarget.Latest, true))
    }
    return parsed.get(fileName)
  }
}

function mentionsLocales(source) {
  return collectNodes(source, (node) => ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)).some(
    (node) => /locales/i.test(node.text),
  )
}

/** Cheap text match for the imports of every file; only the matches are parsed. */
function findImporters(readers, sources) {
  const importers = new Map([...readers].map((reader) => [reader, []]))
  for (const [fileName, text] of sources) {
    for (const [, specifier] of text.matchAll(/(?:from|import\(|import)\s*['"](\.[^'"]+)['"]/g)) {
      const target = resolveSource(path.resolve(path.dirname(fileName), specifier), sources)
      importers.get(target)?.push(fileName)
    }
  }
  return importers
}

function importedConstants(source, fileName, sources, parse) {
  return relativeImports(source, fileName).flatMap(({ file, names }) => {
    const target = resolveSource(file, sources)
    if (!target || names.length === 0) return []
    const constants = constInitializers(parse(target))
    return names.filter((name) => constants.has(name)).map((name) => unwrap(constants.get(name)))
  })
}

/**
 * @param {Map<string, string>} sources  absolute file name as `path.resolve` returns it -> source text
 * @param {readonly string[]} namespaces
 * @returns {{ file: string, line: number, reason: string }[]}
 */
export function findLocaleNamespaceReads(sources, namespaces) {
  const parse = createParser(sources)
  const names = new Set(namespaces)
  // After the start, a computed part or a language directory: `fixtures/reports.json` is no locale file.
  const fileNamePattern = new RegExp(`(?:^|${PLACEHOLDER}/?|\\}\\}/|(?:^|/)[a-z]{2}/)(${namespaces.join('|')})\\.json$`)
  const readers = [...sources.keys()].filter((name) => /locales/i.test(sources.get(name)) && mentionsLocales(parse(name)))
  const importers = findImporters(readers, sources)
  const findings = new Map()

  const report = (node, reason) => {
    const source = node.getSourceFile()
    // TypeScript stores file names with forward slashes; the keys of `sources` use the separator of the platform.
    const file = path.normalize(source.fileName)
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
    findings.set(`${file}:${line}:${reason}`, { file, line, reason })
  }
  const reportFileNames = (fileName) => {
    const constants = constInitializers(parse(fileName))
    for (const node of collectNodes(parse(fileName), isStringExpression)) {
      const match = fileNamePattern.exec(staticText(node, constants))
      if (match) report(node, `reads ${match[1]}.json`)
    }
  }
  const reportNamespaceStrings = (root) => {
    for (const node of plainStrings(root)) {
      if (names.has(node.text)) report(node, `passes '${node.text}' to a computed locale file name`)
    }
  }

  for (const reader of readers) {
    const source = parse(reader)
    const constants = constInitializers(source)
    for (const call of collectNodes(source, (node) => listsLocales(node, constants))) {
      report(call, 'lists the locales directory and so reads every namespace')
    }
    for (const fileName of [reader, ...importers.get(reader)]) reportFileNames(fileName)
    const computesName = collectNodes(source, isStringExpression).some((node) => COMPUTED_JSON_NAME.test(staticText(node, constants)))
    if (!computesName) continue
    const roots = [source, ...importers.get(reader).map(parse), ...importedConstants(source, reader, sources, parse)]
    roots.forEach(reportNamespaceStrings)
  }
  return [...findings.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

/** @returns {Map<string, string>} */
export function readSources(roots) {
  const files = roots.filter((root) => existsSync(root)).flatMap(listSourceFiles)
  return new Map(files.map((file) => [file, readFileSync(file, 'utf8')]))
}
