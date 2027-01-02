import type { QueryClient } from '@tanstack/react-query'
import { customFieldKeys } from '@/api/custom-fields'
import { getErrorCode } from '@/lib/error-utils'

/**
 * CF15: a value was refused because its field was archived meanwhile. The definitions are read again, so the
 * open form drops the field and keeps everything else.
 */
export function refreshArchivedCustomFields(client: QueryClient, error: unknown) {
  if (getErrorCode(error) !== 'CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED') return
  void client.invalidateQueries({ queryKey: customFieldKeys.all })
}
