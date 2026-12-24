import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')
const LOCALES = join(SRC, '..', '..', '..', 'locales')
const INFO_HINT_FILE = join('components', 'ui', 'info-hint.tsx')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [path] : []
  })
}

const files = sourceFiles(SRC).map((path) => ({ rel: relative(SRC, path), text: readFileSync(path, 'utf8') }))

function infoHintBlocks(text: string): string[] {
  return [...text.matchAll(/<InfoHint\b[\s\S]*?<\/InfoHint>/g)].map((match) => match[0])
}

function flatKeys(language: 'de' | 'en'): Set<string> {
  const keys = new Set<string>()
  const walk = (value: unknown, prefix: string) => {
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) walk(child, prefix ? `${prefix}.${key}` : key)
    } else if (typeof value === 'string' && value.trim() !== '') {
      keys.add(prefix)
    }
  }
  for (const name of readdirSync(join(LOCALES, language))) {
    if (!name.endsWith('.json')) continue
    const data = JSON.parse(readFileSync(join(LOCALES, language, name), 'utf8')) as Record<string, unknown>
    walk(data, '')
  }
  return keys
}

describe('InfoHint guard', () => {
  it('no file other than info-hint.tsx imports lucide Info', () => {
    const offenders = files
      .filter((file) => file.rel !== INFO_HINT_FILE)
      .filter((file) => /import\s*\{[^}]*\bInfo\b(?!\w)[^}]*\}\s*from\s*['"]lucide-react['"]/.test(file.text))
      .map((file) => file.rel)

    expect(offenders).toEqual([])
  })

  it('every migrated hint (AUT-843/AUT-844) is still rendered inside an InfoHint', () => {
    const required: Record<string, string[]> = {
      'components/settings/MarginRulesTab.tsx': ['marginRules.activeRules.infoAria', 'marginRules.activeRules.description'],
      'components/settings/accounting-export-settings-panel.tsx': [
        'accountingExport.header.info',
        'accountingExport.history.info',
      ],
      'components/settings/accounting-export-preview-card.tsx': ['accountingExport.preview.blockersNote'],
      'components/settings/data-import/data-import-source-step.tsx': [
        'dataImport.consent.infoAria',
        'dataImport.consent.description',
        'dataImport.source.templateFieldsInfo',
        'dataImport.source.templateFields',
        'dataImport.source.templateRequired',
        'dataImport.source.templateAllowedValues',
        'dataImport.source.templateDateFormat',
      ],
      'components/settings/legal-entities-settings-tab.tsx': [
        'legalEntities.profile.mappings.description',
        'legalEntities.create.countryInfo',
      ],
      'components/settings/legal-entities/seller-form.tsx': ['legalEntities.seller.countryInfo'],
      'pages/agent/AgentSupervisionPage.tsx': ['banner.infoAria', 'banner.description'],
      'components/settings/VoiceTranslationSettingsTab.tsx': ['voiceTranslation.credentialInfoAria', 'voiceTranslation.credentialInfo'],
      'components/vehicles/VehicleGewaehrleistungSection.tsx': ['gewaehrleistungSection.repairsNoteAria', 'gewaehrleistungSection.repairsNote'],
      'components/vehicles/VehiclePickerlSection.tsx': ['pickerlSection.warningsInfoAria'],
      'components/workshop/WorkshopEstimateCard.tsx': ['estimateCard.sendDisabledLegalInfoAria', 'estimateCard.sendDisabledLegalReason'],
      'features/dashboard-widgets/DashboardWidgetsGrid.tsx': ['dashboard.emptyWidgetsInfoAria', 'dashboard.emptyWidgetsHint'],
      'pages/agent/components/DecisionShadowTab.tsx': ['decisionShadow.infoAria', 'decisionShadow.description'],
      'pages/vehicle-stock/VehicleSaleWarrantySection.tsx': ['sale.warranty.repairsNoteAria', 'sale.warranty.repairsNote'],
      'components/customers/CustomerNotesCard.tsx': ['notes.privacyInfoAria', 'notes.legalHint'],
    }
    for (const [rel, keys] of Object.entries(required)) {
      const file = files.find((entry) => entry.rel.replaceAll('\\', '/') === rel)
      const blocks = infoHintBlocks(file?.text ?? '').join('\n')
      for (const key of keys) expect(blocks, `${rel} renders ${key} inside InfoHint`).toContain(`'${key}'`)
    }
  })

  it('every translation key used inside an InfoHint exists in DE and EN', () => {
    const de = flatKeys('de')
    const en = flatKeys('en')
    const missing: string[] = []
    for (const file of files) {
      for (const block of infoHintBlocks(file.text)) {
        for (const match of block.matchAll(/\bt\(\s*['"]([\w.:-]+)['"]/g)) {
          const key = match[1]!.replace(/^[\w-]+:/, '')
          if (!de.has(key)) missing.push(`${file.rel}: de ${key}`)
          if (!en.has(key)) missing.push(`${file.rel}: en ${key}`)
        }
      }
    }

    expect(missing).toEqual([])
  })

  it('never places an InfoHint inside a heading element', () => {
    const offenders = files
      .filter((file) => /<h[1-6]\b[^>]*>(?:(?!<\/h[1-6]>)[\s\S])*<InfoHint\b/.test(file.text))
      .map((file) => file.rel)

    expect(offenders).toEqual([])
  })
})
