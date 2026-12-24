import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { buttonVariants } from './button'

/**
 * Button, Input, SelectTrigger, Textarea, TabsTrigger and ToggleGroupItem carry their own 44px floor below `sm`
 * (button.mobile.test.tsx, input.mobile.test.tsx, textarea.test.tsx, toggle-group.mobile.test.tsx). As long as no call
 * site switches the floor off, each of them is tall enough on a phone in every state, also in dialogs and menus that
 * no browser test opens.
 */
const SRC = join(__dirname, '..', '..')

/** `max-sm:min-h-0` to `max-sm:min-h-10`, also `max-md:`/`max-lg:`, with `!`, or with a value in px below 44. */
const FLOOR_OFF = /max-(?:sm|md|lg):(?:[\w-]+:)*!?min-h-(?:0|px|\d\.5|[1-9]|10|\[(?:\d|[1-3]\d|4[0-3])(?:\.\d+)?px\])(?![\w./])/g
/** The primitives with a floor, and wrappers named after them (`SubmitButton`). A container may have any height. */
const WITH_FLOOR = /(?:Button|Input|Textarea|SelectTrigger|TabsTrigger|ToggleGroupItem)$/

function descendants(node: ts.Node): ts.Node[] {
  const children: ts.Node[] = []
  ts.forEachChild(node, (child) => void children.push(child))
  return children.flatMap((child) => [child, ...descendants(child)])
}

/** The class names of a control: its `className`, or the call of `buttonVariants()` that styles a link as a button. */
function controlClasses(node: ts.Node): ts.Node[] {
  if (ts.isCallExpression(node)) return node.expression.getText() === 'buttonVariants' ? [node] : []
  if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return []
  if (!WITH_FLOOR.test(node.tagName.getText())) return []
  return node.attributes.properties.filter((attribute) => attribute.name?.getText() === 'className')
}

/** The classes that switch the floor of a control off, written at the control or in a variable of the same file. */
function floorsSwitchedOff(source: string): string[] {
  // Parsing is slow, and almost no file has such a class.
  if (source.search(FLOOR_OFF) < 0) return []
  const nodes = descendants(ts.createSourceFile('file.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))
  const variables = new Map(nodes.filter(ts.isVariableDeclaration).map((variable) => [variable.name.getText(), variable.initializer]))
  const classes = nodes.flatMap(controlClasses).flatMap((node) => [node, ...descendants(node)])
  const used = classes.filter(ts.isIdentifier).flatMap((name) => variables.get(name.text) ?? [])
  const texts = [...classes, ...used.flatMap((node) => [node, ...descendants(node)])].filter(
    (node) => ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node),
  )
  return [...new Set(texts)].flatMap((node) => node.getText().match(FLOOR_OFF) ?? [])
}

describe('44px floor of the UI primitives', () => {
  it.each(['default', 'sm', 'lg', 'icon'] as const)('Button size=%s has the floor', (size) => {
    expect(buttonVariants({ size }).split(' ')).toContain('max-sm:min-h-11')
  })

  it('TabsTrigger has the floor', () => {
    expect(readFileSync(join(__dirname, 'tabs.tsx'), 'utf8')).toMatch(/TabsPrimitive\.Trigger[\s\S]*max-sm:min-h-11[\s\S]*TabsTrigger\.displayName/)
  })

  it.each([
    ['at the control', '<Button className="max-sm:min-h-0" />', 1],
    ['every form of it', '<Input className={cn("max-md:!min-h-8", small && `max-sm:min-h-[36px] ${more}`)} />', 2],
    ['in a variable', 'const compact = "max-sm:min-h-9"; const x = <SelectTrigger className={compact}>a</SelectTrigger>', 1],
    ['on a link styled as a button', '<Link className={buttonVariants({ className: "max-sm:min-h-0" })} />', 1],
    ['on a wrapper', '<SubmitButton className="max-sm:min-h-0" />', 1],
    ['not a floor of 44px or a floor from sm up', '<Button className="max-sm:min-h-11 max-sm:min-h-[44px] sm:min-h-0 max-sm:min-w-0" />', 0],
    ['not a container', '<div className="max-md:min-h-0 overflow-hidden"><Button /></div>', 0],
    ['not a fraction', '<Textarea className="max-sm:min-h-1/2" />', 0],
    ['not a comment', '<Button className={/* max-sm:min-h-0 */ "w-full"} />', 0],
  ])('finds a floor that is switched off: %s', (_name, source, count) => {
    expect(floorsSwitchedOff(source)).toHaveLength(count)
  })

  it('no call site switches the floor off: use a larger control, not a smaller target', () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) => floorsSwitchedOff(readFileSync(join(SRC, file), 'utf8')).map((name) => `${file}: ${name}`))
    expect(offenders).toEqual([])
  })
})
