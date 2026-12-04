import path from 'node:path'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const webRoot = path.resolve(import.meta.dirname, '..')
const eslint = new ESLint({ cwd: webRoot })

it.each([
  ['src/example.test.tsx', "screen.getByRole('button', { name: 'Datum', exact: true })", 1],
  ['src/example.test.tsx', "findAllByRole('button', { 'exact': false })", 1],
  ['src/example.test.tsx', "screen.getByRole('button', { name: 'Datum' })", 0],
  ['src/example.test.tsx', "screen.getByText('Datum', { exact: true })", 0],
  ['e2e/example.spec.ts', "page.getByRole('button', { name: 'Datum', exact: true })", 0],
])('checks role query options in %s for %s', async (file, query, expected) => {
  const [result] = await eslint.lintText(`export const button = ${query}`, { filePath: path.join(webRoot, file) })
  expect(result.messages.filter((message) => message.ruleId === 'no-restricted-syntax')).toHaveLength(expected)
})
