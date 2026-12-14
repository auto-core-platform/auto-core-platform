import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'

/** Runs a part-line mutation and answers with a success or an error toast (AUT-2404). */
export async function runPartLineAction(
  action: () => Promise<unknown>,
  success: string,
  failed: string,
): Promise<void> {
  try {
    await action()
    toast.success(success)
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, failed))
  }
}
