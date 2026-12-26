import { PublishedActionButton, type PublishedActionButtonProps } from '@/features/actions/PublishedActionButton'
import { useCancellationTexts } from './use-cancellation-texts'

export function CancellationButton(props: PublishedActionButtonProps<ReturnType<typeof useCancellationTexts>['t']>) {
  const { t } = useCancellationTexts()
  return <PublishedActionButton t={t} {...props} />
}
