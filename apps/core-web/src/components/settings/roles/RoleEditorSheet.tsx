import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { TenantRole } from '@/api/tenant-roles'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { DiscardChangesDialog } from '@/components/ui/discard-changes-dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'

import { ConflictHint } from './ConflictHint'
import { PermissionPicker } from './PermissionPicker'
import { AffectedMembersDialog, ArchiveRoleDialog } from './RoleConfirmDialogs'
import { MissingRights, NewTemplateRights } from './RoleRightsHints'
import { RoleTemplateChoice } from './RoleTemplateChoice'
import { roleName } from './role-name'
import { useRoleEditor } from './use-role-editor'

type Editor = ReturnType<typeof useRoleEditor>

/** Why Save is off, one short line; null when it is on. */
function saveBlocker(t: TFunction<'settings'>, editor: Editor, missing: readonly string[]): string | null {
  if (!editor.draft.name.trim()) return t('team.roles.blocked.name')
  if (editor.conflict) return t('team.roles.blocked.conflict')
  if (missing.length > 0) return t('team.roles.blocked.notHeld')
  if (!editor.dirty) return t('team.roles.blocked.unchanged')
  return null
}

function ArchiveControl({ editor }: { editor: Editor }) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)
  const role = editor.role
  if (!role) return null
  const reason = role.memberCount > 0 ? t('team.roles.blocked.assigned', { count: role.memberCount }) : null
  return (
    <div className='space-y-1'>
      <Button
        type='button'
        variant='outline'
        className='min-h-11'
        disabled={editor.busy || Boolean(reason)}
        aria-describedby={reason ? 'role-archive-reason' : undefined}
        onClick={() => setOpen(true)}
      >
        {t('team.roles.archive.button')}
      </Button>
      <DisabledReason id='role-archive-reason' reason={reason} />
      <ArchiveRoleDialog
        open={open}
        name={role.name}
        onClose={() => setOpen(false)}
        onConfirm={() => {
          setOpen(false)
          void editor.archive()
        }}
      />
    </div>
  )
}

function EditorActions({ editor, missing, onCancel }: { editor: Editor; missing: string[]; onCancel: () => void }) {
  const { t } = useTranslation(['settings', 'common'])
  const reason = saveBlocker(t, editor, missing)
  return (
    <div className='flex flex-wrap items-start justify-between gap-3 border-t pt-4'>
      <ArchiveControl editor={editor} />
      <div className='ml-auto flex flex-col items-end gap-1'>
        <div className='flex gap-2'>
          <Button type='button' variant='outline' className='min-h-11' onClick={onCancel}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type='button'
            className='min-h-11'
            disabled={editor.busy || Boolean(reason)}
            aria-describedby={reason ? 'role-save-reason' : undefined}
            onClick={() => void editor.save()}
          >
            {t('common:actions.save')}
          </Button>
        </div>
        <DisabledReason id='role-save-reason' reason={reason} />
      </div>
    </div>
  )
}

function EditorForm({
  initial,
  onClose,
  onCancel,
  guardRef,
}: {
  initial: TenantRole | null
  onClose: () => void
  onCancel: () => void
  guardRef: React.MutableRefObject<boolean>
}) {
  const { t } = useTranslation(['settings', 'common'])
  const { permissions: held } = useAccess()
  const editor = useRoleEditor(initial, onClose)
  const protectedRole = Boolean(initial?.systemKey)
  // Rights in the draft that the actor does not hold, or that the server refused to grant.
  const missing = protectedRole
    ? []
    : [...editor.draft.permissionIds].filter((id) => !(held as ReadonlySet<string>).has(id) || editor.refused.includes(id))
  React.useEffect(() => {
    guardRef.current = editor.dirty
    return () => {
      guardRef.current = false
    }
  }, [editor.dirty, guardRef])

  return (
    // Off while a request runs: a reload would overwrite what is typed meanwhile.
    <fieldset disabled={editor.busy} className='min-w-0 space-y-4'>
      {editor.conflict ? <ConflictHint onReload={() => void editor.reload()} isReloading={editor.busy} /> : null}
      {initial ? null : <RoleTemplateChoice selected={editor.templateKey} onChoose={editor.chooseTemplate} />}
      <div className='space-y-2'>
        <Label htmlFor='role-name' className={protectedRole ? undefined : REQUIRED_LABEL_CLASS}>
          {t('team.roles.editor.name')}
        </Label>
        <Input
          id='role-name'
          maxLength={100}
          value={protectedRole && initial ? roleName(initial) : editor.draft.name}
          readOnly={protectedRole}
          aria-required={!protectedRole}
          onChange={(event) => editor.setName(event.target.value)}
          {...fieldInvalidProps('role-name-error', editor.nameError)}
        />
        <FieldError id='role-name-error' message={editor.nameError} />
      </div>
      {editor.role && !protectedRole ? (
        <NewTemplateRights
          ids={(editor.role.newTemplatePermissionIds ?? []).filter((id) => !editor.draft.permissionIds.has(id))}
          held={held}
          onAdd={editor.addPermissions}
        />
      ) : null}
      <PermissionPicker
        selected={editor.draft.permissionIds}
        held={held}
        readOnly={protectedRole}
        onToggle={editor.togglePermission}
      />
      <MissingRights ids={missing} />
      {protectedRole ? null : <EditorActions editor={editor} missing={missing} onCancel={onCancel} />}
      <AffectedMembersDialog
        members={editor.holders}
        added={editor.changes.added}
        removed={editor.changes.removed}
        onClose={editor.closeConfirm}
        onConfirm={() => void editor.apply()}
      />
    </fieldset>
  )
}

/** `role` is null for a new role; the sheet asks before unsaved input is thrown away. */
export function RoleEditorSheet({
  open,
  role,
  onClose,
}: {
  open: boolean
  role: TenantRole | null
  onClose: () => void
}) {
  const { t } = useTranslation('settings')
  const dirty = React.useRef(false)
  const discard = useDiscardConfirm({
    isOpen: open,
    extras: () => [dirty.current, false],
    onOpenChange: (next) => (next ? undefined : onClose()),
  })
  const title = role
    ? t(role.systemKey ? 'team.roles.editor.viewTitle' : 'team.roles.editor.editTitle')
    : t('team.roles.editor.newTitle')
  return (
    <Sheet open={open} onOpenChange={discard.requestOpenChange}>
      <SheetContent side='right' className='w-full overflow-y-auto sm:max-w-xl' onFocusCapture={discard.onFocusCapture}>
        <SheetHeader className='mb-6'>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className='sr-only'>{title}</SheetDescription>
        </SheetHeader>
        {open ? (
          <EditorForm
            initial={role}
            onClose={onClose}
            onCancel={() => discard.requestOpenChange(false)}
            guardRef={dirty}
          />
        ) : null}
      </SheetContent>
      <DiscardChangesDialog {...discard.confirmProps} />
    </Sheet>
  )
}
