import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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
const FLOOR_OFF = /max-(?:sm|md|lg):(?:[\w-]+:)*!?min-h-(?:0|px|\d\.5|[1-9]|10|\[(?:\d|[1-3]\d|4[0-3])(?:\.\d+)?px\])(?![\w.])/g
const COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm

function floorsSwitchedOff(source: string): string[] {
  return source.replace(COMMENT, '').match(FLOOR_OFF) ?? []
}

describe('44px floor of the UI primitives', () => {
  it.each(['default', 'sm', 'lg', 'icon'] as const)('Button size=%s has the floor', (size) => {
    expect(buttonVariants({ size }).split(' ')).toContain('max-sm:min-h-11')
  })

  it('TabsTrigger has the floor', () => {
    expect(readFileSync(join(__dirname, 'tabs.tsx'), 'utf8')).toMatch(/TabsPrimitive\.Trigger[\s\S]*max-sm:min-h-11[\s\S]*TabsTrigger\.displayName/)
  })

  it('finds the classes that switch the floor off', () => {
    expect(floorsSwitchedOff('"max-sm:min-h-0 max-md:!min-h-8 max-sm:min-h-[36px]"')).toHaveLength(3)
    expect(floorsSwitchedOff('"max-sm:min-h-11 max-sm:min-h-[44px] sm:min-h-0 max-sm:min-w-0"')).toEqual([])
  })

  it('no call site switches the floor off: use a larger control, not a smaller target', () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) => floorsSwitchedOff(readFileSync(join(SRC, file), 'utf8')).map((name) => `${file}: ${name}`))
    expect(offenders).toEqual([])
  })
})
