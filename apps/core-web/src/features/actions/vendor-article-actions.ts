import { Pencil, Plus, Trash2 } from 'lucide-react'
import type { TFunction } from 'i18next'
import { canManageVendorArticles } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

type Navigate = { navigate: (to: string) => void }
export type VendorArticleRowAction = EntityActionDefinition<{ id: string }, Navigate>

/** AUT-3712: assigning works from every tab of the supplier page; the tab opens its dialog from the address. */
export function createVendorArticleAssignAction(t: TFunction<'finance'>): VendorArticleRowAction {
  return {
    id: ENTITY_ACTION_IDS.vendorArticleAssign,
    kind: 'navigate',
    label: t('vendorArticles.assign'),
    icon: Plus,
    isAllowed: canManageVendorArticles,
    isEnabled: () => true,
    run: (vendor, { navigate }) => navigate(`/vendors/${vendor.id}?tab=articles&add=article`),
  }
}

export type VendorArticleHandlers = {
  edit: (id: string) => void
  remove: (id: string) => void
}

/** Change and remove, one child entry per listed article. */
export function createVendorArticleRowActions(
  t: TFunction<'finance'>,
  rows: { id: string; name: string }[],
  handlers: VendorArticleHandlers,
): VendorArticleRowAction[] {
  const group = (id: string, label: string, icon: VendorArticleRowAction['icon'], run: (rowId: string) => void): VendorArticleRowAction => ({
    id,
    label,
    icon,
    isAllowed: canManageVendorArticles,
    isEnabled: () => rows.length > 0,
    children: rows.map((row) => ({
      id: `${id}.${row.id.replaceAll('-', '')}`,
      label: row.name,
      run: () => run(row.id),
    })),
    run: () => {},
  })
  return [
    group(ENTITY_ACTION_IDS.vendorArticleEdit, t('vendorArticles.edit'), Pencil, handlers.edit),
    group(ENTITY_ACTION_IDS.vendorArticleRemove, t('vendorArticles.remove'), Trash2, handlers.remove),
  ]
}

let tabActions: { vendorId: string; actions: VendorArticleRowAction[] } | null = null

export function setVendorArticlePaletteActions(next: { vendorId: string; actions: VendorArticleRowAction[] } | null): void {
  tabActions = next
}

export function vendorArticlePaletteActions(vendorId: string): VendorArticleRowAction[] {
  return tabActions?.vendorId === vendorId ? tabActions.actions : []
}

/** Static list for the registry fixtures. */
export function createVendorArticleActions(t: TFunction<'finance'>): VendorArticleRowAction[] {
  return [createVendorArticleAssignAction(t), ...createVendorArticleRowActions(t, [], { edit: () => {}, remove: () => {} })]
}
