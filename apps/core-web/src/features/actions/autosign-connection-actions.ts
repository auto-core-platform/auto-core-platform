import type { TFunction } from 'i18next'
import { CheckCircle2, KeyRound, Plus, Power, PowerOff, RotateCw, ShieldCheck, Trash2 } from 'lucide-react'

import { can, type Access } from '@/access/access'
import type { AutosignConnection, AutosignFailedRequest } from '@/api/autosign-connections'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type AutosignPageContext = { openCreate: () => void }
export type AutosignConnectionContext = {
  test: (connection: AutosignConnection) => void
  confirmAvv: (connection: AutosignConnection) => void
  setEnabled: (connection: AutosignConnection, enabled: boolean) => void
  replaceKey: (connection: AutosignConnection) => void
  retire: (connection: AutosignConnection) => void
}

export type AutosignFailedRequestContext = { retry: (request: AutosignFailedRequest) => void }

const canManageAutosign = (access: Access | null | undefined) => can(access, 'settings.integrations.autosign.manage')

/** "Verbindung anlegen": page button and Cmd+K (`?action=` opens the dialog). */
export function createAutosignPageActions(t: TFunction<'settings'>): EntityActionDefinition<object, AutosignPageContext>[] {
  return [
    {
      id: ids.autosignConnectionCreate,
      kind: 'dialog',
      label: t('autosign.actions.create'),
      paletteLabel: t('autosign.actions.createPalette'),
      searchKeywords: 'autosign Unterschrift Tablet Verbindung',
      icon: Plus,
      isAllowed: canManageAutosign,
      isEnabled: () => true,
      run: (_record, { openCreate }) => openCreate(),
    },
  ]
}

/** Why "Aktivieren" is not possible yet; `undefined` when it is. */
export function autosignEnableBlockedReason(connection: AutosignConnection, t: TFunction<'settings'>): string | undefined {
  return connection.avvConfirmedAt ? undefined : t('autosign.disabled.avv')
}

/** Row actions of one connection; retired connections offer none. Same gate as the settings API. */
export function createAutosignConnectionActions(t: TFunction<'settings'>): EntityActionDefinition<AutosignConnection, AutosignConnectionContext>[] {
  const open = (connection: AutosignConnection) => connection.retiredAt === null
  return [
    {
      id: ids.autosignConnectionTest,
      kind: 'run',
      label: t('autosign.actions.test'),
      icon: CheckCircle2,
      isAllowed: canManageAutosign,
      isEnabled: open,
      run: (connection, { test }) => test(connection),
    },
    {
      id: ids.autosignConnectionConfirmAvv,
      kind: 'run',
      label: t('autosign.actions.confirmAvv'),
      icon: ShieldCheck,
      isAllowed: canManageAutosign,
      isEnabled: (connection) => open(connection) && connection.avvConfirmedAt === null,
      confirm: { title: t('autosign.avvDialog.title'), description: t('autosign.avvDialog.description'), confirmLabel: t('autosign.avvDialog.confirm') },
      run: (connection, { confirmAvv }) => confirmAvv(connection),
    },
    {
      id: ids.autosignConnectionEnable,
      kind: 'run',
      label: t('autosign.actions.enable'),
      icon: Power,
      isAllowed: canManageAutosign,
      isEnabled: (connection) => open(connection) && !connection.enabled && connection.avvConfirmedAt !== null,
      whenUnavailable: (connection) => (connection.enabled || !open(connection) ? 'hide' : 'disable'),
      unavailableReason: (connection) => autosignEnableBlockedReason(connection, t),
      run: (connection, { setEnabled }) => setEnabled(connection, true),
    },
    {
      id: ids.autosignConnectionDisable,
      kind: 'run',
      label: t('autosign.actions.disable'),
      icon: PowerOff,
      isAllowed: canManageAutosign,
      isEnabled: (connection) => open(connection) && connection.enabled,
      run: (connection, { setEnabled }) => setEnabled(connection, false),
    },
    {
      id: ids.autosignConnectionReplaceKey,
      kind: 'dialog',
      label: t('autosign.actions.replaceKey'),
      icon: KeyRound,
      isAllowed: canManageAutosign,
      isEnabled: open,
      run: (connection, { replaceKey }) => replaceKey(connection),
    },
    {
      id: ids.autosignConnectionRetire,
      kind: 'run',
      label: t('autosign.actions.retire'),
      icon: Trash2,
      destructive: true,
      confirm: { title: t('autosign.retireDialog.title'), description: t('autosign.retireDialog.description'), confirmLabel: t('autosign.retireDialog.confirm') },
      isAllowed: canManageAutosign,
      isEnabled: open,
      run: (connection, { retire }) => retire(connection),
    },
  ]
}

/** "Erneut versuchen" on a failed request: a new request replaces it, the old one stays failed. */
export function createAutosignFailedRequestActions(t: TFunction<'settings'>): EntityActionDefinition<AutosignFailedRequest, AutosignFailedRequestContext>[] {
  return [
    {
      id: ids.autosignFailedRequestRetry,
      kind: 'run',
      label: t('autosign.failed.retry'),
      icon: RotateCw,
      isAllowed: canManageAutosign,
      isEnabled: () => true,
      run: (request, { retry }) => retry(request),
    },
  ]
}
