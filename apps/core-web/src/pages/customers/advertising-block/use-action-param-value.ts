import { useSearchParams } from 'react-router-dom'
import { ACTION_DIALOG_SEARCH_PARAM } from '@/features/actions/use-action-dialog-param'

export function useActionParamValue(): string | null {
  return useSearchParams()[0].get(ACTION_DIALOG_SEARCH_PARAM)
}
