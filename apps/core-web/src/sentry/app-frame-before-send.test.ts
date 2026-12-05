// @vitest-environment node
import type { ErrorEvent } from '@sentry/react'
import { describe, expect, it } from 'vitest'
import { hasOnlyNonAppFrames } from './app-frame-before-send'

const eventWith = (filenames: (string | undefined)[]) =>
  ({
    exception: { values: [{ type: 'TypeError', stacktrace: { frames: filenames.map((filename) => ({ filename })) } }] },
  }) as unknown as ErrorEvent

describe('hasOnlyNonAppFrames', () => {
  it('flags anonymous-only and filename-less frames', () => {
    expect(hasOnlyNonAppFrames(eventWith(['<anonymous>']))).toBe(true)
    expect(hasOnlyNonAppFrames(eventWith([undefined, '']))).toBe(true)
    expect(hasOnlyNonAppFrames(eventWith(['chrome-extension://abc/content.js']))).toBe(true)
  })

  it('keeps events with at least one app frame', () => {
    expect(hasOnlyNonAppFrames(eventWith(['<anonymous>', 'https://app.example.com/assets/index-a1.js']))).toBe(false)
  })

  it('does not judge events without frames', () => {
    expect(hasOnlyNonAppFrames({} as ErrorEvent)).toBe(false)
  })
})
