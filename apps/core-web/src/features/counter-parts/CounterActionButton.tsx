import { useMemo } from 'react'
import { RunActionButton, type RunAction, type RunActionButtonProps } from '@/features/actions/RunActionButton'
import { useCounterTexts } from './use-counter-texts'

type CounterActionButtonProps = Omit<RunActionButtonProps, 'action'> & {
  createAction: (t: ReturnType<typeof useCounterTexts>['t']) => RunAction
}

/** A counter-part button that is also offered in Cmd+K while it is on screen. */
export function CounterActionButton({ createAction, ...props }: CounterActionButtonProps) {
  const { t } = useCounterTexts()
  const action = useMemo(() => createAction(t), [createAction, t])
  return <RunActionButton action={action} {...props} />
}
