import { PublishedActionButton, type PublishedActionButtonProps } from '@/features/actions/PublishedActionButton'
import { useCounterTexts } from './use-counter-texts'

/** A counter-part button that is also offered in Cmd+K while it is on screen. */
export function CounterActionButton(props: PublishedActionButtonProps<ReturnType<typeof useCounterTexts>['t']>) {
  const { t } = useCounterTexts()
  return <PublishedActionButton t={t} {...props} />
}
