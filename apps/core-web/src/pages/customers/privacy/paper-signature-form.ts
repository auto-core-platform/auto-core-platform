import type { PrivacyControllerState } from '@/api/customer-privacy-declarations'

export type PaperVersion = PrivacyControllerState['paperVersions'][number]

export type PaperForm = {
  templateVersionId: string
  signedOn: string
  file: File | null
  granted: ReadonlySet<string>
}

export type PaperBlockedReason = 'dateAndFile' | 'date' | 'file' | 'fileTooLarge'

export const MAX_PAPER_FILE_BYTES = 10 * 1024 * 1024

export const consentKey = (consent: PaperVersion['consents'][number]) => `${consent.purpose}:${consent.channel}`

/** The version preselected in the dialog: the published one, otherwise the newest. */
export function initialPaperForm(state: PrivacyControllerState): PaperForm {
  const current = state.paperVersions.find((version) => version.templateVersionId === state.currentVersion?.templateVersionId)
  return {
    templateVersionId: (current ?? state.paperVersions[0])?.templateVersionId ?? '',
    signedOn: '',
    file: null,
    granted: new Set(),
  }
}

/** What still keeps the save button disabled; `null` when the paper can be saved. */
export function paperBlockedReason(form: PaperForm): PaperBlockedReason | null {
  if (!form.signedOn) return form.file ? 'date' : 'dateAndFile'
  if (!form.file) return 'file'
  return form.file.size > MAX_PAPER_FILE_BYTES ? 'fileTooLarge' : null
}

/** The multipart body of the paper route; only boxes of the chosen version are sent. */
export function paperFormData(controllerId: string, form: PaperForm, version: PaperVersion | undefined): FormData {
  const body = new FormData()
  body.set('controllerLegalEntityId', controllerId)
  body.set('templateVersionId', form.templateVersionId)
  body.set('signedOn', form.signedOn)
  for (const consent of version?.consents ?? []) {
    if (form.granted.has(consentKey(consent))) body.append('granted', consentKey(consent))
  }
  if (form.file) body.set('file', form.file)
  return body
}
