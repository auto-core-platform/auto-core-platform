import { describe, expect, it } from 'vitest'

import { createBlockedReason, EMPTY_CREATE_FORM, toggleValue } from './autosign-view'

describe('createBlockedReason', () => {
  it('names the first missing required field, in form order', () => {
    expect(createBlockedReason(EMPTY_CREATE_FORM)).toBe('entity')
    const withEntity = { ...EMPTY_CREATE_FORM, legalEntityId: 'e1' }
    expect(createBlockedReason(withEntity)).toBe('baseUrl')
    expect(createBlockedReason({ ...withEntity, baseUrl: ' https://sign.example.at ' })).toBe('apiUser')
    expect(createBlockedReason({ ...withEntity, baseUrl: 'https://sign.example.at', apiUserId: 'acp' })).toBe('apiKey')
  })

  it('allows the submit once every required field is filled', () => {
    expect(createBlockedReason({ ...EMPTY_CREATE_FORM, legalEntityId: 'e1', baseUrl: 'https://sign.example.at', apiUserId: 'acp', apiKey: 'k' })).toBeNull()
  })
})

describe('toggleValue', () => {
  it('adds once and removes', () => {
    expect(toggleValue(['a'], 'b', true)).toEqual(['a', 'b'])
    expect(toggleValue(['a', 'b'], 'b', true)).toEqual(['a', 'b'])
    expect(toggleValue(['a', 'b'], 'a', false)).toEqual(['b'])
  })
})
