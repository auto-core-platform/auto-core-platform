import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'

/** A dialog closes only when its save worked; otherwise it stays open and says why. */
export async function saveAndClose(save: () => Promise<unknown>, onClose: () => void, fallback: string) {
  try {
    await save()
    onClose()
  } catch (error) {
    toast.error(getErrorMessage(error, fallback))
  }
}
