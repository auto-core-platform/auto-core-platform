import path from 'node:path'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const webRoot = path.resolve(import.meta.dirname, '..')
const eslint = new ESLint({ cwd: webRoot })

it.each([
  ['src/api/example.ts', 'AbortSignal.any([])', 1],
  ['src/components/ui/example.tsx', "AbortSignal['any']([])", 1],
  ['src/api/example.ts', 'AbortSignal.timeout(1)', 0],
  ['src/api/merge-abort-signals.ts', 'AbortSignal.any([])', 0],
])('checks direct AbortSignal.any use in %s for %s', async (file, code, expected) => {
  const [result] = await eslint.lintText(`export const signal = ${code}`, { filePath: path.join(webRoot, file) })
  expect(result.messages.filter((message) => message.ruleId === 'no-restricted-properties')).toHaveLength(expected)
})
