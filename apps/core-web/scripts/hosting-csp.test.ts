// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Keeps the Content-Security-Policy-Report-Only header in firebase.json in step with the pages and the deploy settings. */
const repoRoot = resolve(import.meta.dirname, '../../..')
const read = (file: string) => readFileSync(resolve(repoRoot, file), 'utf8')

type HeaderRule = { source: string; headers: { key: string; value: string }[] }
const rules = (JSON.parse(read('firebase.json')) as { hosting: { headers: HeaderRule[] } }).hosting.headers

const policies = rules.flatMap(({ source, headers }) =>
  headers.filter(({ key }) => key.toLowerCase().startsWith('content-security-policy')).map((header) => ({ source, ...header })),
)
const directives = new Map(
  (policies[0]?.value ?? '').split(';').map((directive) => {
    const [name, ...sources] = directive.trim().split(/\s+/)
    return [name, sources] as const
  }),
)
const sourcesOf = (name: string) => directives.get(name) ?? []

/** Every script element without `src`, also one with other attributes such as `type="module"`. */
const inlineScriptHashes = (file: string) =>
  [...read(file).matchAll(/<script\b(?![^>]*\ssrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map(
    (match) => `'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`,
  )

/** Default of a substitution in cloudbuild.yaml, the only pipeline that deploys Firebase Hosting. */
function substitution(name: string): string {
  const value = new RegExp(`^ {2}${name}: "?([^"\\s]+)"?$`, 'm').exec(read('cloudbuild.yaml'))?.[1]
  if (!value) throw new Error(`${name} has no value in cloudbuild.yaml`)
  return value
}

describe('Content-Security-Policy-Report-Only in firebase.json (AUT-4951)', () => {
  it('is sent once, for every path, and never as the enforcing header', () => {
    expect(policies.map(({ source, key }) => ({ source, key }))).toEqual([
      { source: '**', key: 'Content-Security-Policy-Report-Only' },
    ])
  })

  it('sends no reports: the page URL of a public link can contain its token', () => {
    expect([...directives.keys()].filter((name) => name.startsWith('report'))).toEqual([])
    const keys = rules.flatMap(({ headers }) => headers.map(({ key }) => key.toLowerCase()))
    expect(keys.filter((key) => ['report-to', 'reporting-endpoints'].includes(key))).toEqual([])
  })

  it('allows exactly the inline scripts of index.html and offline.html, by hash', () => {
    const expected = [...inlineScriptHashes('apps/core-web/index.html'), ...inlineScriptHashes('apps/core-web/public/offline.html')]
    expect(expected).toHaveLength(2)
    expect(sourcesOf('script-src').filter((source) => source.startsWith("'sha256-"))).toEqual(expected)
  })

  it('allows no eval and no inline script in general', () => {
    expect(sourcesOf('default-src')).toEqual(["'self'"])
    const directivesWith = (source: string) => [...directives].filter(([, sources]) => sources.includes(source)).map(([name]) => name)
    expect(directivesWith("'unsafe-eval'")).toEqual([])
    expect(directivesWith("'unsafe-inline'")).toEqual(['style-src'])
  })

  it('knows the API, WebSocket and Firebase sign-in origins that the release build uses', () => {
    const api = new URL(substitution('_VITE_SOCKET_BASE_URL')).host
    expect(sourcesOf('connect-src')).toEqual(expect.arrayContaining([`https://${api}`, `wss://${api}`]))
    expect(sourcesOf('frame-src')).toContain(`https://${substitution('_VITE_FIREBASE_AUTH_DOMAIN')}`)
  })
})
