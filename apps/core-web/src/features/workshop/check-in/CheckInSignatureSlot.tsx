import type { RefObject } from 'react'
import { CheckInSignaturePad, type CheckInSignaturePadHandle } from './CheckInSignaturePad'
import type { SignatureInk } from './signature-ink'

type Props = {
  readOnly: boolean
  signedByName: string
  onSignedByNameChange: (value: string) => void
  acknowledged: boolean
  onAcknowledgedChange: (value: boolean) => void
  padRef: RefObject<CheckInSignaturePadHandle | null>
  signaturePreviewUrl?: string | null
  onSignatureCanvasClear?: () => void
  onInkChange?: (hasInk: boolean) => void
  inkRef: RefObject<SignatureInk>
  inkBasis: string
  missing?: { acknowledged: boolean; name: boolean; signature: boolean }
}

export function CheckInSignatureSlot(props: Props) {
  return <CheckInSignaturePad {...props} />
}
