import type { TFunction } from 'i18next'
import { FileCheck2, PencilLine, ShieldCheck, Trash2, Upload } from 'lucide-react'

import { can, type Access } from '@/access/access'
import type { PrivacyVersion } from '@/api/privacy-declaration-templates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type PrivacyPageContext = { openUpload: () => void }
export type PrivacyVersionContext = {
  validate: (version: PrivacyVersion) => void
  editManifest: (version: PrivacyVersion) => void
  publish: (version: PrivacyVersion) => void
  retire: (version: PrivacyVersion) => void
}

/** Same gate as the API: autosign management plus recording consent. */
const canManagePrivacy = (access: Access | null | undefined) =>
  can(access, 'settings.integrations.autosign.manage') && can(access, 'customer.consent.record')

const isDraft = (version: PrivacyVersion) => version.status === 'DRAFT'

/** Why "Veröffentlichen" is not possible yet; `undefined` when it is. */
export function privacyPublishBlockedReason(version: PrivacyVersion, t: TFunction<'settings'>): string | undefined {
  if (!isDraft(version)) return undefined
  if (!version.check) return t('autosign.privacy.disabled.notChecked')
  return version.check.ok ? undefined : t('autosign.privacy.disabled.checkFailed')
}

/** "Datenschutzerklärung hochladen": page button and Cmd+K (`?action=` opens the dialog). */
export function createAutosignPrivacyPageActions(t: TFunction<'settings'>): EntityActionDefinition<object, PrivacyPageContext>[] {
  return [
    {
      id: ids.autosignPrivacyUpload,
      kind: 'dialog',
      label: t('autosign.privacy.actions.upload'),
      paletteLabel: t('autosign.privacy.actions.uploadPalette'),
      searchKeywords: 'autosign Datenschutz DSGVO Vorlage PDF hochladen',
      icon: Upload,
      isAllowed: canManagePrivacy,
      isEnabled: () => true,
      run: (_record, { openUpload }) => openUpload(),
    },
  ]
}

/** Row actions of one template version: a draft is checked, edited and published; a published version is retired. */
export function createAutosignPrivacyVersionActions(t: TFunction<'settings'>): EntityActionDefinition<PrivacyVersion, PrivacyVersionContext>[] {
  return [
    {
      id: ids.autosignPrivacyValidate,
      kind: 'run',
      label: t('autosign.privacy.actions.validate'),
      icon: FileCheck2,
      isAllowed: canManagePrivacy,
      isEnabled: isDraft,
      run: (version, { validate }) => validate(version),
    },
    {
      id: ids.autosignPrivacyEditManifest,
      kind: 'dialog',
      label: t('autosign.privacy.actions.editManifest'),
      icon: PencilLine,
      isAllowed: canManagePrivacy,
      isEnabled: isDraft,
      run: (version, { editManifest }) => editManifest(version),
    },
    {
      id: ids.autosignPrivacyPublish,
      kind: 'run',
      label: t('autosign.privacy.actions.publish'),
      icon: ShieldCheck,
      isAllowed: canManagePrivacy,
      isEnabled: (version) => isDraft(version) && version.check?.ok === true,
      whenUnavailable: (version) => (isDraft(version) ? 'disable' : 'hide'),
      unavailableReason: (version) => privacyPublishBlockedReason(version, t),
      confirm: {
        title: t('autosign.privacy.publishDialog.title'),
        description: t('autosign.privacy.publishDialog.description'),
        confirmLabel: t('autosign.privacy.publishDialog.confirm'),
      },
      run: (version, { publish }) => publish(version),
    },
    {
      id: ids.autosignPrivacyRetire,
      kind: 'run',
      label: t('autosign.privacy.actions.retire'),
      icon: Trash2,
      destructive: true,
      isAllowed: canManagePrivacy,
      isEnabled: (version) => version.status === 'PUBLISHED',
      confirm: {
        title: t('autosign.privacy.retireDialog.title'),
        description: t('autosign.privacy.retireDialog.description'),
        confirmLabel: t('autosign.privacy.retireDialog.confirm'),
      },
      run: (version, { retire }) => retire(version),
    },
  ]
}
