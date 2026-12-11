import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'

/** Button of a local form control (zone picker, camera, add): no entity action, so it is not a registry action. */
export function LoanerFormButton(props: ComponentProps<typeof Button>) {
  return <Button type='button' {...props} />
}
