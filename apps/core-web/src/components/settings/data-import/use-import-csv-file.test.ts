import { renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'

import { useImportCsvFile } from './use-import-csv-file'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const file = new File(['unused'], 'customers.csv', { type: 'text/csv' })
Object.defineProperty(file, 'arrayBuffer', {
  value: async () => new TextEncoder().encode('id;name\n1;"Jörg\n2;x\n').buffer,
})

describe('useImportCsvFile', () => {
  afterEach(async () => {
    vi.clearAllMocks()
    await changeUiLanguage('de')
  })

  it.each([
    ['de' as const, 'Anführungszeichen in Zeile 2 nicht geschlossen. Bitte prüfen Sie die Datei.'],
    ['en' as const, 'Quote in line 2 is not closed. Check the file.'],
  ])('rejects a file with an unclosed quote in %s', async (language: 'de' | 'en', message: string) => {
    await changeUiLanguage(language)
    await ensureNamespaceLoaded('errors')
    const { result } = renderHook(() => useImportCsvFile({ entityType: 'CUSTOMER', fields: [] }))

    await expect(result.current.parseCsvFile(file)).resolves.toBeNull()

    expect(toast.error).toHaveBeenCalledWith(message)
  })
})
