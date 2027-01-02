import { describe, expect, it } from 'vitest'
import { rebaseDefinitionForm, toDefinitionForm, type DefinitionForm } from './custom-field-form'

const form = (over: Partial<DefinitionForm>): DefinitionForm => ({ ...toDefinitionForm(null), ...over })

describe('rebaseDefinitionForm (AUT-4284: reload after a version conflict)', () => {
  it('keeps the English label a colleague gave another option, also when one was typed and erased', () => {
    const base = form({ optionsText: 'Rot\nBlau\nGrau' })
    const latest = form({ optionsText: 'Rot\nBlau\nGrau', optionLabelsEn: { Rot: 'Red' } })
    const mine = form({ optionsText: 'Rot\nBlau\nGrau', optionLabelsEn: { Blau: 'Blue', Grau: '' } })

    const merged = rebaseDefinitionForm(mine, base, latest)

    expect(merged.optionLabelsEn).toEqual({ Rot: 'Red', Blau: 'Blue' })
  })

  it('keeps a label the user emptied on purpose', () => {
    const base = form({ optionLabelsEn: { Rot: 'Red' } })

    expect(rebaseDefinitionForm(form({ optionLabelsEn: { Rot: '' } }), base, base).optionLabelsEn).toEqual({ Rot: '' })
  })

  it('merges options both sides added or removed', () => {
    const base = form({ optionsText: 'Rot\nBlau\nGrau' })
    const latest = form({ optionsText: 'Rot\nGrau\nGrün' })
    const mine = form({ optionsText: 'Rot\nBlau\nGelb' })

    expect(rebaseDefinitionForm(mine, base, latest).optionsText).toBe('Rot\nGelb\nGrün')
  })
})
