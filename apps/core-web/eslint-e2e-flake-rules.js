/**
 * Rules against flaky Playwright specs. Two of them find one-off checks. A one-off check reads a value once, right after an action, and
 * fails whenever the page is a moment slower. `eslint-e2e-flake.config.js` turns them on; see e2e/README.md.
 *
 * These two prefer precision over coverage: they follow variables, parameters and return values inside one file only.
 */

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])
/** Calls whose callback the browser runs later: page.route, page.on, and local wrappers such as mockJson. */
const HANDLER_CALL = /^(route|routeWebSocket|on|once|onMessage|exposeFunction|exposeBinding)$|^(mock|intercept)[A-Z]/
const MUTATING_METHODS = new Set(['push', 'unshift', 'splice', 'add', 'set'])
const NETWORK_WAIT = /^waitFor(Request|Response|Event|AutoSave)$/
/** What a user does. After one of these, the request it triggers is still on its way. */
const ACTION =
  /^(click|dblclick|tap|fill|clear|type|press|pressSequentially|check|uncheck|setChecked|selectOption|setInputFiles|dragTo|drop|up|blur|dispatchEvent|goto|reload|goBack|goForward|navigate)$/
/** Web-first matchers that can show the answer of a request. */
const OUTCOME_MATCHER = /^(toBeVisible|toBeHidden|toBeAttached|toHaveCount|toHaveText|toContainText|toHaveURL|toHaveTitle|toBeInViewport)$/
/** Matchers that count too, unless they look at the element the user just used: `aria-pressed` changes without a request. */
const ELEMENT_MATCHER = /^(toHaveAttribute|toHaveCSS)$/
/** Matchers on a form field: they pass as soon as the user has typed or clicked, whatever the request does. */
const FIELD_MATCHER = /^(toHaveValues?|toBeFocused|toBeChecked|toBeEditable)$/
/** Local helpers that wait, by name: expectSaved(page), waitForToast(page). */
const WAITING_HELPER = /^(expect|wait|assert|verify|settled)[A-Z]/
const EXISTENCE_MATCHERS = new Set(['toBeNull', 'toBeDefined', 'toBeUndefined', 'toBeTruthy'])
const EMPTY_MATCHERS = new Set(['toBeNull', 'toBeUndefined', 'toBeFalsy'])
/** The key of a capture that is the variable itself, not one of its properties. */
const SELF = ''

const isFunction = (node) => FUNCTION_TYPES.has(node?.type)

function calleeName(call) {
  const callee = call.callee
  return callee.type === 'MemberExpression' ? callee.property.name : callee.name
}

/** Strips await, `!`, `as T`, `?.` wrappers and parentheses-like nodes. */
function unwrap(node) {
  let current = node
  while (current && ['AwaitExpression', 'TSNonNullExpression', 'TSAsExpression', 'ChainExpression'].includes(current.type)) {
    current = current.argument ?? current.expression
  }
  return current
}

/** Visits a subtree; `visit` returns false to skip the children of a node. */
function walk(node, visitorKeys, visit) {
  if (visit(node) === false) return
  for (const key of visitorKeys[node.type] ?? []) {
    for (const child of [node[key]].flat()) {
      if (child) walk(child, visitorKeys, visit)
    }
  }
}

function* ancestors(node) {
  for (let current = node.parent; current; current = current.parent) yield current
}

/** `expect(value)` or `expect.soft(value)`. */
function isPlainExpect(call) {
  const { callee } = call
  if (callee.type === 'Identifier') return callee.name === 'expect'
  return callee.type === 'MemberExpression' && callee.object.name === 'expect' && callee.property.name === 'soft'
}

/** `expect.poll(fn)`, `expect(fn).toPass()` or `page.waitForFunction(fn)`: Playwright runs the callback until it passes. */
function isRetryingCall(call) {
  if (call.type !== 'CallExpression') return false
  const name = calleeName(call)
  if (name === 'poll') return call.callee.object?.name === 'expect'
  return name === 'waitForFunction' || (isPlainExpect(call) && isFunction(call.arguments[0]))
}

function isInsideRetry(node) {
  for (const ancestor of ancestors(node)) {
    if (isFunction(ancestor) && isRetryingCall(ancestor.parent)) return true
  }
  return false
}

/** The matcher behind an expect call: `expect(x).not.toBe(1)` gives { name: 'toBe', negated: true, args: [1] }. */
function matcherOf(expectCall) {
  let member = expectCall.parent
  let negated = false
  while (member?.type === 'MemberExpression' && ['not', 'resolves'].includes(member.property.name)) {
    negated ||= member.property.name === 'not'
    member = member.parent
  }
  if (member?.type !== 'MemberExpression' || member.parent.type !== 'CallExpression') return null
  return { name: member.property.name, negated, args: member.parent.arguments }
}

function isEmptyValue(node) {
  if (!node) return false
  if (node.type === 'Literal') return !node.value
  if (node.type === 'Identifier') return node.name === 'undefined'
  if (node.type === 'ArrayExpression') return node.elements.length === 0
  return node.type === 'ObjectExpression' && node.properties.every((property) => isEmptyValue(property.value))
}

/** The matcher of a plain, one-off `expect(value)`; null for everything else. */
function oneOffMatcher(call) {
  if (!isPlainExpect(call) || !call.arguments[0] || isInsideRetry(call)) return null
  return matcherOf(call)
}

/** Checks that nothing happened: waiting for "nothing" with a poll would pass at once and prove no more. */
function isNegativeCheck({ name, negated, args }, value) {
  // `expect(paths.every(...)).toBe(true)` says that nothing else was sent.
  if (value.type === 'CallExpression' && calleeName(value) === 'every') return true
  return negated || EMPTY_MATCHERS.has(name) || isEmptyValue(args[0])
}

/** Maps every identifier node to the variable it refers to. */
function resolveIdentifiers(scopeManager) {
  const resolved = new Map()
  for (const scope of scopeManager.scopes) {
    for (const reference of scope.references) {
      if (reference.resolved) resolved.set(reference.identifier, reference.resolved)
    }
  }
  return resolved
}

const oneOffGeometry = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow expect() on a boundingBox() that was read only once' },
    schema: [],
    messages: {
      oneOff:
        'This checks a boundingBox() that was read once. The layout can still move, so the test fails now and then. ' +
        'Read and check it in a retry: `await expect.poll(async () => Math.round((await locator.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)`, ' +
        'or put the read and all its checks into `await expect(async () => { ... }).toPass()`. ' +
        'Round before you compare: the browser reports 43.99998 for 44.',
    },
  },
  create(context) {
    const { scopeManager, visitorKeys } = context.sourceCode
    let resolved
    /** Several checks of one read are one finding: they need one fix. */
    const reported = new Set()

    function isFirstCheck(sources) {
      const known = sources.size > 0 && [...sources].every((variable) => reported.has(variable))
      for (const variable of sources) reported.add(variable)
      return !known
    }

    function readsBoundingBox(root, seen = new Set()) {
      let found = false
      walk(root, visitorKeys, (node) => {
        if (found || isFunction(node)) return false
        found =
          (node.type === 'CallExpression' && calleeName(node) === 'boundingBox') ||
          (node.type === 'Identifier' && comesFromBoundingBox(resolved.get(node), seen))
        return !found
      })
      return found
    }

    function comesFromBoundingBox(variable, seen) {
      if (!variable || seen.has(variable)) return false
      seen.add(variable)
      return variable.defs.some((def) => def.type === 'Variable' && def.node.init && readsBoundingBox(def.node.init, seen))
    }

    return {
      Program() {
        resolved = resolveIdentifiers(scopeManager)
      },
      CallExpression(node) {
        const matcher = oneOffMatcher(node)
        if (!matcher || EXISTENCE_MATCHERS.has(matcher.name)) return
        const sources = new Set()
        if (readsBoundingBox(node.arguments[0], sources) && isFirstCheck(sources)) context.report({ node: node.parent, messageId: 'oneOff' })
      },
    }
  },
}

/** Finds the variables of one file that a route handler or page listener fills. */
class CaptureIndex {
  constructor({ ast, scopeManager, visitorKeys }) {
    this.visitorKeys = visitorKeys
    this.resolved = resolveIdentifiers(scopeManager)
    /** variable -> the captured property names, or SELF */
    this.captures = new Map()
    this.handlers = new Set()
    const nodes = []
    walk(ast, visitorKeys, (node) => void nodes.push(node))
    this.calls = nodes.filter((node) => node.type === 'CallExpression')
    this.awaits = nodes.filter((node) => node.type === 'AwaitExpression')
    this.collectHandlers()
    for (const node of nodes) this.collectMutation(node)
    this.links = [...this.argumentLinks(), ...this.returnLinks(nodes)]
    this.propagate()
  }

  /** The function a callee or argument names, when it is defined in this file. */
  functionOf(node) {
    if (isFunction(node)) return node
    const def = node?.type === 'Identifier' ? this.resolved.get(node)?.defs[0] : undefined
    if (def?.type === 'FunctionName') return def.node
    return def?.type === 'Variable' && isFunction(def.node.init) ? def.node.init : null
  }

  collectHandlers() {
    for (const call of this.calls) {
      if (!HANDLER_CALL.test(calleeName(call) ?? '')) continue
      for (const argument of call.arguments) {
        const handler = this.functionOf(argument)
        if (handler) this.handlers.add(handler)
      }
    }
  }

  handlerAround(node) {
    for (const ancestor of ancestors(node)) if (this.handlers.has(ancestor)) return ancestor
    return null
  }

  collectMutation(node) {
    const target = mutationTarget(node)
    const handler = target && this.handlerAround(node)
    if (!handler) return
    const { variable, key } = this.splitTarget(target)
    // A variable declared inside the handler never leaves it.
    if (!variable || isWithin(variable.scope.block, handler)) return
    this.add(variable, key)
  }

  /** `state.created[0]` gives the variable `state` and the key `created`; `queries` gives `queries` and SELF. */
  splitTarget(target) {
    let node = unwrap(target)
    let key = SELF
    while (node.type === 'MemberExpression') {
      key = node.computed ? SELF : node.property.name
      node = unwrap(node.object)
    }
    return { variable: node.type === 'Identifier' ? this.resolved.get(node) : undefined, key }
  }

  add(variable, key) {
    const keys = this.captures.get(variable) ?? new Set()
    this.captures.set(variable, keys)
    if (keys.has(key)) return false
    keys.add(key)
    return true
  }

  /** `mockApi(page, state)`: what the function captures in its parameter, the caller sees in `state`. */
  argumentLinks() {
    return this.calls.flatMap((call) => {
      const params = this.functionOf(call.callee)?.params ?? []
      return params.flatMap((param, index) => {
        const from = this.parameterVariable(param)
        const argument = unwrap(call.arguments[index])
        const to = argument?.type === 'Identifier' ? this.resolved.get(argument) : undefined
        return from && to ? [{ from, to, key: null }] : []
      })
    })
  }

  parameterVariable(param) {
    const name = param.type === 'AssignmentPattern' ? param.left : param
    if (name.type !== 'Identifier') return undefined
    return [...this.resolved.values()].find((variable) => variable.identifiers.includes(name))
  }

  /** `const calls = await mockApi(page)`: what the function returns, the caller sees in `calls` or its destructured names. */
  returnLinks(nodes) {
    return nodes.flatMap((node) => {
      const call = node.type === 'VariableDeclarator' ? unwrap(node.init) : null
      const source = call?.type === 'CallExpression' ? this.functionOf(call.callee) : null
      return source ? this.returnedCaptures(source).flatMap((returned) => this.bindReturned(node.id, returned)) : []
    })
  }

  returnedCaptures(source) {
    const values = source.body.type === 'BlockStatement' ? [] : [source.body]
    walk(source.body, this.visitorKeys, (node) => {
      if (node.type === 'ReturnStatement' && node.argument) values.push(node.argument)
      return !isFunction(node)
    })
    return values.map(unwrap).flatMap((value) => {
      if (value.type === 'Identifier') return [{ from: this.resolved.get(value), key: null }]
      if (value.type !== 'ObjectExpression') return []
      return value.properties
        .filter((property) => property.value?.type === 'Identifier')
        .map((property) => ({ from: this.resolved.get(property.value), key: property.key.name }))
    })
  }

  bindReturned(id, { from, key }) {
    if (!from) return []
    const bindings =
      id.type === 'ObjectPattern' ? id.properties.filter((property) => key && property.key?.name === key).map((property) => property.value) : [id]
    return bindings
      .map((binding) => this.parameterVariable(binding))
      .filter(Boolean)
      .map((to) => ({ from, to, key: id.type === 'ObjectPattern' ? null : key }))
  }

  propagate() {
    let changed = true
    while (changed) {
      changed = false
      for (const { from, to, key } of this.links) {
        for (const captured of [...(this.captures.get(from) ?? [])]) changed = this.add(to, key ?? captured) || changed
      }
    }
  }

  /** The captured values a subtree reads, as `{ variable, key }`. */
  readsIn(root) {
    const reads = []
    walk(root, this.visitorKeys, (node) => {
      if (isFunction(node)) return false
      const keys = node.type === 'Identifier' ? this.captures.get(this.resolved.get(node)) : undefined
      const property = node.parent.type === 'MemberExpression' && node.parent.object === node ? node.parent.property.name : undefined
      const key = keys?.has(property) ? property : SELF
      if (keys?.has(key)) reads.push({ variable: this.resolved.get(node), key })
      return true
    })
    return reads
  }
}

function mutationTarget(node) {
  if (node.type === 'AssignmentExpression') return node.left
  if (node.type === 'UpdateExpression') return node.argument
  const isMutatingCall =
    node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && MUTATING_METHODS.has(node.callee.property.name)
  return isMutatingCall ? node.callee.object : null
}

function isWithin(node, container) {
  return node.range[0] >= container.range[0] && node.range[1] <= container.range[1]
}

/** The locator of an awaited web-first assertion, with the matcher name: `await expect(input).toHaveValue('x')`. */
function webFirstAssertion(call) {
  const matcher = calleeName(call) ?? ''
  if (!matcher.startsWith('to') || call.parent.type !== 'AwaitExpression') return null
  let node = call.callee
  while (node.type === 'MemberExpression') node = node.object
  return node.type === 'CallExpression' && isPlainExpect(node) ? { matcher, locator: node.arguments[0] } : null
}

/**
 * True when something since the last user action can show that the request was answered: a wait, or a web-first check of
 * content. Content of a field whose value or focus the test also checks does not count: that is the field just typed into.
 * `recent` holds the calls since `action`.
 */
function showsOutcome(recent, action, textOf) {
  if (recent.some((call) => isRetryingCall(call) || WAITING_HELPER.test(calleeName(call) ?? ''))) return true
  const assertions = recent.map(webFirstAssertion).filter(Boolean)
  const fields = new Set(assertions.filter(({ matcher }) => FIELD_MATCHER.test(matcher)).map(({ locator }) => textOf(locator)))
  const used = action?.callee.type === 'MemberExpression' ? textOf(action.callee.object) : null
  return assertions.some(({ matcher, locator }) => {
    const text = textOf(locator)
    if (fields.has(text)) return false
    return OUTCOME_MATCHER.test(matcher) || (ELEMENT_MATCHER.test(matcher) && text !== used)
  })
}

const isDescribe = (call) => call?.type === 'CallExpression' && calleeName(call) === 'describe'

/** The whole test (or helper function) around a node, including its test.step callbacks. */
function enclosingTest(node) {
  let outermost = null
  for (const ancestor of ancestors(node)) {
    if (!isFunction(ancestor)) continue
    if (isDescribe(ancestor.parent)) break
    outermost = ancestor
  }
  return outermost
}

const oneOffCapture = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow a plain expect() on data that a route handler or page listener collects, without a retrying wait' },
    schema: [],
    messages: {
      oneOff:
        'A route handler or page listener fills `{{name}}` in the background; a plain expect() reads it once and can be too early. ' +
        'Poll for it: `await expect.poll(() => {{name}}).toEqual(...)`. Plain checks are fine after such a wait, until the next user action.',
    },
  },
  create(context) {
    const { sourceCode } = context
    let index

    /** Calls that ran before `node` in the same test, the latest first. Handler callbacks run at another time. */
    function callsBefore(node) {
      const test = enclosingTest(node)
      if (!test) return []
      return index.calls
        .filter((call) => call.range[1] <= node.range[0] && isWithin(call, test) && !index.handlerAround(call))
        .sort((a, b) => b.range[1] - a.range[1])
    }

    /** `await page.waitForResponse(...)`, also through Promise.all or a variable: `const done = ...; await done`. */
    function awaitsNetwork(awaited) {
      let found = false
      walk(awaited.argument, sourceCode.visitorKeys, (node) => {
        if (found || isFunction(node)) return false
        const init = node.type === 'Identifier' ? index.resolved.get(node)?.defs[0]?.node.init : null
        const call = node.type === 'CallExpression' ? node : init
        found = call?.type === 'CallExpression' && NETWORK_WAIT.test(calleeName(call) ?? '')
        return !found
      })
      return found
    }

    /** Since the last user action, the test waited for the captured value, for the network, or for a visible outcome. */
    function isAwaitedBefore(node) {
      const calls = callsBefore(node)
      const position = calls.findIndex((call) => ACTION.test(calleeName(call) ?? ''))
      const action = calls[position]
      const recent = position === -1 ? calls : calls.slice(0, position)
      if (showsOutcome(recent, action, (locator) => sourceCode.getText(locator))) return true
      const test = enclosingTest(node)
      const from = action?.range[1] ?? 0
      return index.awaits.some(
        (awaited) => awaited.range[1] > from && awaited.range[1] <= node.range[0] && test && isWithin(awaited, test) && awaitsNetwork(awaited),
      )
    }

    return {
      Program() {
        index = new CaptureIndex(sourceCode)
      },
      CallExpression(node) {
        const matcher = oneOffMatcher(node)
        if (!matcher || isNegativeCheck(matcher, node.arguments[0]) || index.handlerAround(node)) return
        const [read] = index.readsIn(node.arguments[0])
        if (!read || isAwaitedBefore(node)) return
        const name = read.key === SELF ? read.variable.name : `${read.variable.name}.${read.key}`
        context.report({ node: node.parent, messageId: 'oneOff', data: { name } })
      },
    }
  },
}

const isTypeOnly = (node) => node.importKind === 'type'
const isTypeOnlyExport = (node) => node.exportKind === 'type'

/** The runtime `test`: named, or reachable through a default or namespace import. */
function importsTest(specifier) {
  if (specifier.type !== 'ImportSpecifier') return true
  return !isTypeOnly(specifier) && specifier.imported.name === 'test'
}

const isPlaywright = (source) => /^@?playwright\/test$/.test(source?.value)

/** Reads of what is on the page right now. */
const PRESENCE_READ = /^(count|isVisible|isHidden)$/
/** These waits say nothing about the content: a list can still be loading. */
const NO_CONTENT_WAIT = /^waitFor(LoadState|Timeout)$/
/** Imported helpers that run before the page opens. */
const SETUP_HELPER = /^(mock|intercept|ensure|seed|stub)[A-Z]/

/** Knows whether a page had shown content before a place in the file. Follows helpers of the file into and out of their calls. */
class ContentHistory {
  constructor({ ast, scopeManager, visitorKeys, getText }) {
    this.resolved = resolveIdentifiers(scopeManager)
    this.getText = getText
    this.calls = []
    walk(ast, visitorKeys, (node) => void (node.type === 'CallExpression' && this.calls.push(node)))
  }

  definitionOf(call) {
    const def = call.callee.type === 'Identifier' ? this.resolved.get(call.callee)?.defs[0] : undefined
    const value = def?.type === 'Variable' ? def.node.init : def?.node
    return { helper: isFunction(value) ? value : null, imported: def?.type === 'ImportBinding' }
  }

  /** The calls of `scope` that end before `end`, the latest first. */
  callsIn(scope, end) {
    return this.calls
      .filter((call) => call.range[1] <= end && isWithin(call, scope.body) && !NO_CONTENT_WAIT.test(calleeName(call) ?? ''))
      .sort((a, b) => b.range[1] - a.range[1])
  }

  /** true: content was shown since the last action. false: it was not. null: `scope` neither acts nor waits before `end`. */
  shownIn(scope, end, seen) {
    const recent = []
    for (const call of this.callsIn(scope, end)) {
      const isAction = ACTION.test(calleeName(call) ?? '')
      const helper = isAction ? null : this.shownByHelper(call, seen)
      if (isAction || helper === false) return this.showsContent(recent, isAction ? call : undefined)
      if (helper) return true
      recent.push(call)
    }
    return this.showsContent(recent, undefined) || null
  }

  showsContent(recent, action) {
    return recent.some((call) => NETWORK_WAIT.test(calleeName(call) ?? '')) || showsOutcome(recent, action, this.getText)
  }

  /** An imported helper may wait, so it gets the benefit of the doubt, unless it only prepares answers. */
  shownByHelper(call, seen) {
    const { helper, imported } = this.definitionOf(call)
    if (imported) return call.parent.type === 'AwaitExpression' && !SETUP_HELPER.test(calleeName(call)) ? true : null
    if (!helper || seen.has(helper)) return null
    return this.shownIn(helper, helper.range[1], new Set([...seen, helper]))
  }

  before(node, seen = new Set()) {
    const scope = enclosingTest(node)
    if (!scope || seen.has(scope)) return false
    const shown = this.shownIn(scope, node.range[0], seen)
    if (shown !== null) return shown
    const callers = this.calls.filter((call) => this.definitionOf(call).helper === scope)
    return callers.length > 0 && callers.every((call) => this.before(call, new Set([...seen, scope])))
  }
}

const oneOffBranch = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow choosing a branch by a one-off count() or isVisible() before the page has shown anything' },
    schema: [],
    messages: {
      oneOff:
        'This chooses a branch by what is on the page at this moment. While the page still loads, the test takes the wrong branch. ' +
        'Wait first for either result: `await expect(row.or(card).first()).toBeVisible()`, for a table row or phone card `isTableRow(page, name)`. ' +
        'Or choose by what the test knows, e.g. the viewport width.',
    },
  },
  create(context) {
    const { sourceCode } = context
    let history

    /** Only branches that act: `if (!(await next.isVisible())) break` or a check of visible buttons takes no wrong way. */
    function acts(branch) {
      let found = false
      walk(branch, sourceCode.visitorKeys, (node) => {
        found ||= node.type === 'CallExpression' && ACTION.test(calleeName(node) ?? '')
        return !found
      })
      return found
    }

    function check(condition) {
      walk(condition, sourceCode.visitorKeys, (node) => {
        if (isFunction(node)) return false
        const call = node.type === 'AwaitExpression' ? node.argument : null
        const isRead = call?.type === 'CallExpression' && call.callee.type === 'MemberExpression' && PRESENCE_READ.test(calleeName(call) ?? '')
        if (isRead && !isInsideRetry(call) && !history.before(call)) context.report({ node: call, messageId: 'oneOff' })
        return true
      })
    }

    return {
      Program(ast) {
        const { scopeManager, visitorKeys } = sourceCode
        history = new ContentHistory({ ast, scopeManager, visitorKeys, getText: (node) => sourceCode.getText(node) })
      },
      IfStatement(node) {
        if (acts(node.consequent) || (node.alternate && acts(node.alternate))) check(node.test)
      },
      ConditionalExpression: (node) => check(node.test),
    }
  },
}

const strictTestImport = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow the `test` of @playwright/test in specs, because it accepts API requests without a mock' },
    schema: [],
    messages: {
      strictTest:
        "Import `test`, `expect` and the types from './fixtures/test' (apps/core-web/e2e/fixtures/test.ts) instead: " +
        'the test then fails when an /api request has no mock, and not only now and then. ' +
        'If that file is missing in your branch, merge main first.',
    },
  },
  create(context) {
    let reported = false
    function report(node) {
      if (reported) return
      reported = true
      // Only the module name: the check compares source text with the merge base, and older specs may still change their import list.
      context.report({ node: node.source, messageId: 'strictTest' })
    }
    return {
      ImportDeclaration(node) {
        if (!isTypeOnly(node) && isPlaywright(node.source) && node.specifiers.some(importsTest)) report(node)
      },
      // A helper that passes the plain `test` on to the specs.
      ExportNamedDeclaration(node) {
        const passesTest = node.specifiers.some((specifier) => !isTypeOnlyExport(specifier) && specifier.local.name === 'test')
        if (!isTypeOnlyExport(node) && isPlaywright(node.source) && passesTest) report(node)
      },
      ExportAllDeclaration(node) {
        if (!isTypeOnlyExport(node) && isPlaywright(node.source)) report(node)
      },
    }
  },
}

export const e2eFlakeRules = {
  'strict-test-import': strictTestImport,
  'no-one-off-geometry': oneOffGeometry,
  'no-one-off-capture': oneOffCapture,
  'no-one-off-branch': oneOffBranch,
}
