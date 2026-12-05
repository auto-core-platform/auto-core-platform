import assert from 'node:assert/strict'
import { test } from 'node:test'

import { findFirebaseDuplicates } from './check-firebase-duplicates.mjs'

const lockWith = (...entries) => ({
  packages: Object.fromEntries(entries.map(([key, version]) => [key, { version }])),
})

test('WHEN the lock has two @firebase/app copies THEN the check fails and names both versions', () => {
  const result = findFirebaseDuplicates(
    lockWith(
      ['node_modules/@firebase/app', '0.16.2'],
      ['node_modules/firebase/node_modules/@firebase/app', '0.16.3'],
    ),
  )
  assert.equal(result.ok, false)
  assert.deepEqual(result.duplicates, { '@firebase/app': ['0.16.2', '0.16.3'] })
})

test('WHEN the lock has one @firebase/app copy THEN the check passes', () => {
  const result = findFirebaseDuplicates(
    lockWith(
      ['node_modules/@firebase/app', '0.16.3'],
      ['node_modules/firebase', '13.4.0'],
      ['apps/core-web', '0.0.0'],
    ),
  )
  assert.equal(result.ok, true)
  assert.deepEqual(result.duplicates, {})
})

test('WHEN another core @firebase package is duplicated THEN the check fails', () => {
  const result = findFirebaseDuplicates(
    lockWith(
      ['node_modules/@firebase/auth', '1.0.0'],
      ['apps/core-web/node_modules/@firebase/auth', '1.1.0'],
    ),
  )
  assert.equal(result.ok, false)
  assert.deepEqual(Object.keys(result.duplicates), ['@firebase/auth'])
})
