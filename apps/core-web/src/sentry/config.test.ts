// @vitest-environment node
import type { ErrorEvent } from '@sentry/react'
import { describe, expect, it } from 'vitest'
import { createSentryOptions } from './config'

describe('createSentryOptions', () => {
  it('builds options from provided env values', () => {
    const options = createSentryOptions({
      MODE: 'production',
      VITE_SENTRY_DSN: 'https://public@example.ingest.sentry.io/123',
      VITE_APP_VERSION: 'core-web@1.2.3',
      VITE_API_BASE_URL: 'https://api.example.com',
    })

    expect(options.dsn).toBe('https://public@example.ingest.sentry.io/123')
    expect(options.environment).toBe('production')
    expect(options.release).toBe('core-web@1.2.3')
    expect(options.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ['user-agent'] }, response: false },
      httpBodies: [],
      urlQueryParams: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user', 'oobCode', 'oobLink', 'continueUrl', 'apiKey', 'mode'] },
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      frameContextLines: 7,
    })
    expect(options.tracesSampleRate).toBe(0.1)
    expect(options.tracePropagationTargets).toEqual([
      'localhost',
      /\/api(?:\/|$)/,
      'https://api.example.com',
    ])
    expect(options.replaysSessionSampleRate).toBe(0.1)
    expect(options.replaysOnErrorSampleRate).toBe(1)
  })

  it('uses VITE_SENTRY_ENVIRONMENT and sample rate overrides', () => {
    const options = createSentryOptions({
      MODE: 'production',
      VITE_SENTRY_ENVIRONMENT: 'qa',
      VITE_SENTRY_TRACES_SAMPLE_RATE: '1',
    })

    expect(options.environment).toBe('qa')
    expect(options.tracesSampleRate).toBe(1)
  })

  it('falls back to safe defaults when optional env is absent', () => {
    const options = createSentryOptions({})

    expect(options.dsn).toBe('')
    expect(options.environment).toBe('development')
    expect(options.release).toBeUndefined()
    expect(options.tracesSampleRate).toBe(1)
  })

  it('does not add an empty API base URL to trace propagation targets', () => {
    const options = createSentryOptions({
      MODE: 'production',
      VITE_API_BASE_URL: '',
    })

    expect(options.tracePropagationTargets).toEqual(['localhost', /\/api(?:\/|$)/])
  })

  it('drops force-closed delete-origin rejections in beforeSend and keeps unrelated errors', () => {
    const options = createSentryOptions({ MODE: 'production' })
    const forceClosed = {
      exception: {
        values: [
          {
            type: 'UnknownError',
            value: 'Connection is closing because of: Force close delete origin',
            mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false },
          },
        ],
      },
    } as unknown as ErrorEvent
    const unrelated = {
      exception: {
        values: [
          {
            type: 'TypeError',
            value: "Cannot read properties of undefined (reading 'id')",
            mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
          },
        ],
      },
    } as unknown as ErrorEvent

    expect(options.beforeSend?.(forceClosed, {})).toBeNull()
    expect(options.beforeSend?.(unrelated, {})).toBe(unrelated)
  })

  it('still tags chunk load errors in beforeSend', () => {
    const options = createSentryOptions({ MODE: 'production' })
    const event = options.beforeSend?.({ tags: {} } as unknown as ErrorEvent, {
      originalException: new TypeError('Failed to fetch dynamically imported module: /assets/a.js'),
    })

    expect(event).toMatchObject({ tags: { chunk_load_recovered: 'true' } })
  })

  it('drops anonymous-only stack events and keeps events with an app frame', () => {
    const options = createSentryOptions({ MODE: 'production' })
    const withFrames = (filenames: string[]) =>
      ({
        exception: {
          values: [{ type: 'TypeError', stacktrace: { frames: filenames.map((filename) => ({ filename })) } }],
        },
      }) as unknown as ErrorEvent
    const anonymousOnly = withFrames(['<anonymous>'])
    const mixed = withFrames(['<anonymous>', 'https://app.example.com/assets/index-a1.js'])

    expect(options.beforeSend?.(anonymousOnly, {})).toBeNull()
    expect(options.beforeSend?.(mixed, {})).toBe(mixed)
  })

  it('AUT-2739: no span, navigation breadcrumb or error contains the oobCode of an email-link login', () => {
    const options = createSentryOptions({ MODE: 'production', VITE_SENTRY_DSN: 'https://p@e.ingest.sentry.io/1' })
    const url = '/login?mode=signIn&oobCode=SECRETX&apiKey=KEYY&continueUrl=https%3A%2F%2Fa.b%2F%3Fx%3D1&lang=de'

    const span = (options.beforeSendSpan as (value: unknown) => unknown)({
      name: url,
      attributes: { 'url.full': `https://app.example${url}`, 'url.query': url.slice(url.indexOf('?') + 1) },
    })
    const breadcrumb = options.beforeBreadcrumb?.(
      { category: 'navigation', data: { from: '/', to: url } },
      undefined,
    )
    const error = options.beforeSend?.(
      { request: { url: `https://app.example${url}` } } as ErrorEvent,
      {},
    )

    for (const out of [span, breadcrumb, error]) {
      const json = JSON.stringify(out)
      expect(json).not.toContain('SECRETX')
      expect(json).not.toContain('KEYY')
      expect(json).not.toContain('a.b')
      expect(json).toContain('mode=[Filtered]')
    }
  })

  it('AUT-2739: the spans the SDK actually sends carry no oobCode', async () => {
    const Sentry = await import('@sentry/react')
    const sent: unknown[] = []
    Sentry.init({
      ...createSentryOptions({
        MODE: 'production',
        VITE_SENTRY_DSN: 'https://p@e.ingest.sentry.io/1',
        VITE_SENTRY_TRACES_SAMPLE_RATE: '1',
      }),
      transport: () => ({
        send: (envelope) => {
          sent.push(envelope)
          return Promise.resolve({})
        },
        flush: () => Promise.resolve(true),
      }),
    })

    const url = 'https://app.example/login?mode=signIn&oobCode=SECRETX'
    Sentry.startSpan({ name: '/login', forceTransaction: true, attributes: { 'url.full': url } }, () => undefined)
    await Sentry.flush(2000)
    await Sentry.close()

    const payload = JSON.stringify(sent)
    expect(payload).toContain('oobCode=[Filtered]')
    expect(payload).not.toContain('SECRETX')
  })

  it('AUT-2739: does not collect the referer', () => {
    const options = createSentryOptions({ MODE: 'production' })
    expect(options.dataCollection?.httpHeaders).toMatchObject({ request: { allow: ['user-agent'] } })
  })
})
