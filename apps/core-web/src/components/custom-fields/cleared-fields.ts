import { toast } from 'sonner'
import type { components } from '@/api/generated/openapi'
import { i18n } from '@/lib/i18n'

export type ClearedCustomField = components['schemas']['ClearedCustomFieldDto']

/** Long enough to read the field names. */
const TOAST_MS = 10_000

/** AUT-4284: the success message of a save; after a change of owner it names the cleared fields. */
export function toastSaved(message: string, cleared: ClearedCustomField[] | undefined) {
  if (!cleared?.length) {
    toast.success(message)
    return
  }
  const english = i18n.language.startsWith('en')
  const fields = cleared.map((field) => (english ? field.label_en || field.label : field.label)).join(', ')
  toast.success(message, { description: i18n.t('common:customFields.cleared', { fields }), duration: TOAST_MS })
}
