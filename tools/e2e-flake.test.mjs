import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { newFindings, snippetOf, toAnnotation, toBaselineJson, toFindings, toSummary } from './e2e-flake-lib.mjs'

const finding = (line, snippet = 'expect(posts).toEqual', file = 'a.spec.ts') => ({ file, line, rule: 'r', message: 'Poll for it.', snippet })

describe('baseline', () => {
  const baseline = JSON.parse(toBaselineJson([finding(3), finding(9), finding(5, 'expect(box.x).toBe')]))

  it('does not depend on line numbers', () => {
    assert.deepEqual(newFindings([finding(30), finding(90), finding(50, 'expect(box.x).toBe')], baseline), [])
  })

  it('reports only the surplus of a known text, and every finding of another text or file', () => {
    const added = finding(120)
    const otherText = finding(4, 'expect(gets).toEqual')
    const otherFile = finding(3, undefined, 'b.spec.ts')
    assert.deepEqual(newFindings([finding(3), otherText, finding(9), added, otherFile], baseline), [otherText, added, otherFile])
  })

  it('accepts what either the baseline or the base branch already contains, without adding both up', () => {
    const atBase = JSON.parse(toBaselineJson([finding(3), finding(9), finding(4, 'expect(gets).toEqual')]))
    const added = finding(120)
    assert.deepEqual(newFindings([finding(3), finding(9), finding(4, 'expect(gets).toEqual'), added], baseline, atBase), [added])
  })

  it('accepts fixed findings', () => {
    assert.deepEqual(newFindings([], baseline), [])
  })

  it('is written in a stable order', () => {
    const findings = [finding(1, 'b'), finding(2, 'a'), finding(3, 'x', '0.spec.ts')]
    assert.equal(toBaselineJson(findings), toBaselineJson(findings.toReversed()))
  })
})

describe('findings', () => {
  const source = 'line one\n  expect(\n    posts,\n  ).toEqual([1])\n'
  const message = { ruleId: 'r', message: 'm', line: 2, column: 3, endLine: 4, endColumn: 12 }

  it('takes the reported text without whitespace differences', () => {
    assert.equal(snippetOf(source, message), 'expect( posts, ).toEqual')
  })

  it('fails on a spec that cannot be parsed', () => {
    const results = [{ filePath: 'a.spec.ts', source, messages: [{ fatal: true, line: 1, message: 'Parsing error' }] }]
    assert.throws(() => toFindings(results, (file) => file), /a\.spec\.ts:1: Parsing error/)
  })
})

describe('report', () => {
  it('escapes annotations', () => {
    assert.equal(
      toAnnotation({ ...finding(7), message: '100%\nnow' }, 'warning'),
      '::warning file=a.spec.ts,line=7,title=Flaky test pattern (r)::100%25%0Anow',
    )
  })

  it('lists every finding with the explanation once', () => {
    const summary = toSummary([finding(3), finding(9)], false)
    assert.match(summary, /2 new flaky test pattern\(s\) in UI specs \(advisory\)/)
    assert.match(summary, /a\.spec\.ts:3/)
    assert.match(summary, /a\.spec\.ts:9/)
    assert.equal(summary.split('Poll for it.').length, 2)
  })
})
