import { describe, expect, it } from 'vitest'
import { settingBody, settingDraft, settingProblem } from './order-setting-draft'

describe('order setting draft', () => {
  it('needs a format for files, an https address and complete order types', () => {
    const draft = settingDraft(null)
    expect(settingProblem(draft)).toBe('format')
    expect(settingProblem({ ...draft, method: 'PORTAL', portalUrl: 'http://portal.test' })).toBe('portal')
    expect(settingProblem({ ...draft, method: 'PORTAL', orderTypes: [{ name: 'Stock', code: '' }] })).toBe('types')
    expect(settingProblem({ ...draft, method: 'PORTAL', portalUrl: 'https://portal.test' })).toBeNull()
  })

  it('sends the default without a brand and no format for other ways', () => {
    expect(settingBody({ ...settingDraft(null), method: 'EMAIL', formatId: 'x' })).toMatchObject({
      brandId: null,
      formatId: null,
      portalUrl: null,
    })
  })
})
