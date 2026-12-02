import path from 'node:path'
import { ESLint } from 'eslint'
import { beforeAll, describe, expect, it } from 'vitest'

const webRoot = path.resolve(import.meta.dirname, '..')
const eslint = new ESLint({ cwd: webRoot })
const sampleComponent = path.join(webRoot, 'src/components/ExampleErrorGuard.tsx')
const sampleApi = path.join(webRoot, 'src/api/example-error-guard.ts')

async function restrictedMessages(code: string, filePath = sampleComponent) {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages.filter((message) => message.ruleId === 'no-restricted-syntax' || message.ruleId === 'api-errors/no-catch-message')
}

describe('no raw error .message or English fallback guard (AUT-853)', () => {
  beforeAll(() => eslint.lintText('', { filePath: sampleComponent }), 30_000)

  it.each([
    `export const f = (error: Error) => error.message`,
    `export const f = (mutationError: Error) => mutationError.message`,
    `export function f() { try { run() } catch (thrown) { return thrown.message } }`,
    `export const f = (error: Error) => error['message']`,
    `export const f = (err: unknown) => (err as Error).message`,
    `export const f = (payload: { message?: string }) => payload.message || 'Failed to save'`,
    `export const f = (error: unknown) => (error instanceof Error ? error.message : 'fallback')`,
    `export const f = (res: { error: Error }) => res.error.message`,
    `export const f = (msg?: string) => msg ?? 'Failed to load items'`,
  ])('fails on raw error .message or English fallback: %s', async (code) => {
    expect(await restrictedMessages(code)).not.toEqual([])
    expect(await restrictedMessages(code, sampleApi)).not.toEqual([])
  })

  it('passes when using getErrorMessage with a translated fallback', async () => {
    const code = `
      import { getErrorMessage } from '@/lib/error-utils'
      export const f = (error: unknown, t: (k: string) => string) =>
        getErrorMessage(error, t('common:saveFailed'))
    `
    expect(await restrictedMessages(code)).toEqual([])
    expect(await restrictedMessages(code, sampleApi)).toEqual([])
  })

  it('ignores test files and allowlisted non-UI files', async () => {
    const code = `export const f = (error: Error) => error.message || 'Failed to load'`
    expect(
      await restrictedMessages(code, path.join(webRoot, 'src/components/Example.test.tsx')),
    ).toEqual([])
    expect(
      await restrictedMessages(
        `export const f = (error: Error) => error.message`,
        path.join(webRoot, 'src/lib/chunk-load-recovery.ts'),
      ),
    ).toEqual([])
  })
})
