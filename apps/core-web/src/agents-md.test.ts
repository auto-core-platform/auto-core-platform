// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const agentsMd = readFileSync(join(import.meta.dirname, '../../../agents.md'), 'utf8')
const mwgSection = agentsMd.split('## Modern Web Guidance')[1] ?? ''

describe('agents.md Modern Web Guidance pointer', () => {
  it('states it is optional and not mandatory', () => {
    expect(mwgSection).toMatch(/optional/i)
    expect(mwgSection).toMatch(/not mandatory/i)
    expect(mwgSection).not.toMatch(/\bmandatory for (all|every)\b/i)
  })

  it('pins search and retrieve to modern-web-guidance@1.0.3', () => {
    expect(mwgSection).toContain('npx -y modern-web-guidance@1.0.3 search "<2-5 English words>"')
    expect(mwgSection).toContain('npx -y modern-web-guidance@1.0.3 retrieve <id>')
    const versions = [...agentsMd.matchAll(/modern-web-guidance@(\S+)/g)].map((m) => m[1].replace(/[^\w.@-]+$/, ''))
    expect(versions.length).toBeGreaterThan(0)
    expect(versions.every((v) => v === '1.0.3')).toBe(true)
  })

  it('never pins @latest', () => {
    expect(agentsMd).not.toContain('modern-web-guidance@latest')
  })

  it('asks to check iOS Safari 16 support first', () => {
    expect(mwgSection).toMatch(/check iOS Safari 16 support/)
  })

  it('keeps search terms free of framework or product names', () => {
    expect(mwgSection).toMatch(/Search terms carry no framework or product names/)
  })
})

describe('agents.md rule for new browser tests', () => {
  const section = (agentsMd.split('## Browser test or component test')[1] ?? '').split('\n## ')[0]

  it('sends single-control logic to component tests and new cases to existing specs', () => {
    expect(section).toMatch(/Playwright .* only for a flow across pages.*First extend the existing spec of the page/)
    expect(section).toMatch(/vitest component test.*input checks.*permissions of single controls/)
  })

  it('stays short, because every agent session loads it', () => {
    expect(section.length).toBeGreaterThan(0)
    expect(section.length).toBeLessThan(1500)
  })
})

describe('agents.md code health commands', () => {
  it('pin the Fallow version that CI runs', () => {
    const workflow = readFileSync(join(import.meta.dirname, '../../../.github/workflows/build.yaml'), 'utf8')
    const ciVersion = workflow.match(/uses: fallow-rs\/fallow@[\s\S]*?\bversion: (\S+)/)?.[1]
    const versions = [...agentsMd.matchAll(/fallow@(\d\S*)/g)].map((m) => m[1])
    expect(versions.length).toBeGreaterThan(0)
    expect(new Set(versions)).toEqual(new Set([ciVersion]))
  })
})
