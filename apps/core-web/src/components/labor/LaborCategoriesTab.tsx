import * as React from "react"
import { useTranslation } from "react-i18next"
import { SafeTrans } from "@/lib/i18n"
import { getErrorMessage } from "@/lib/error-utils"
import { toast } from "sonner"
import { Plus, ChevronRight, ChevronDown, Loader2, GripVertical, Pencil, Trash2 } from "lucide-react"

import {
  useLaborCategories,
  useCreateLaborCategory,
  useUpdateLaborCategory,
  useDeleteLaborCategory,
} from "@/api/labor"
import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { formatCurrency } from "@/lib/format"
import { cn } from "@/lib/utils"

// ── Internal Types ─────────────────────────────────────────────────────────

interface CategoryRow {
  id: string
  name: string
  description: string | null
  sort_order: number | null
  parent_id: string | null
  default_hourly_rate: number | null
  is_active: boolean
  children: CategoryRow[]
}

interface CategoryFormState {
  name: string
  description: string
  sort_order: string
  parent_id: string
  default_hourly_rate: string
  is_active: boolean
}

const defaultFormState: CategoryFormState = {
  name: "",
  description: "",
  sort_order: "",
  parent_id: "none",
  default_hourly_rate: "",
  is_active: true,
}

// ── Inline Rate Editor ─────────────────────────────────────────────────────

function InlineRateEditor({
  value,
  onSave,
}: {
  value: number | null
  onSave: (rate: number | null) => Promise<void>
}) {
  const { t } = useTranslation(["settings", "common"])
  const [editing, setEditing] = React.useState(false)
  const [input, setInput] = React.useState(value != null ? String(value) : "")
  const [isSaving, setIsSaving] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])

  // Sync displayed value when the parent prop changes
  React.useEffect(() => {
    if (!editing) {
      setInput(value != null ? String(value) : "")
    }
  }, [value, editing])

  const handleSave = async () => {
    if (isSaving) return
    const trimmedInput = input.trim()
    const parsed = trimmedInput === "" ? null : parseFloat(trimmedInput)
    
    // Check if input is empty OR if parseFloat resulted in a valid number
    if (trimmedInput !== "" && isNaN(parsed as number)) {
        toast.error(t("labor.categories.invalidRate"))
        setEditing(false)
        setInput(value != null ? String(value) : "")
        return
    }

    const hasChanged = parsed !== value && !(parsed === null && value === null)
    
    if (hasChanged) {
        setIsSaving(true)
        try {
            await onSave(parsed)
        } finally {
            setIsSaving(false)
            setEditing(false)
        }
    } else {
        setEditing(false)
    }
  }

  if (editing) {
    return (
      <Input
        ref={inputRef}
        className="h-6 w-24 text-xs px-1.5 py-0"
        value={input}
        onChange={e => setInput(e.target.value)}
        onBlur={() => void handleSave()}
        onKeyDown={e => {
          if (e.key === "Enter") {
             e.preventDefault()
             void handleSave()
          }
          if (e.key === "Escape") {
            setEditing(false)
            setInput(value != null ? String(value) : "")
          }
        }}
        onClick={e => e.stopPropagation()}
        type="number"
        step="0.01"
        min="0"
        placeholder="—"
        disabled={isSaving}
      />
    )
  }

  return (
    <button
      onClick={e => { e.stopPropagation(); setEditing(true) }}
      className="text-xs text-muted-foreground hover:underline cursor-pointer tabular-nums min-w-[64px] text-left"
      title={t("labor.categories.tree.rateTitle")}
    >
      {value != null ? formatCurrency(value) : <span className="text-muted-foreground">{t("labor.categories.notSet")}</span>}
    </button>
  )
}

// ── Category Tree Row ──────────────────────────────────────────────────────

interface DragProps {
  dragging: string | null
  over: string | null
  onDragStart: (e: React.DragEvent, id: string) => void
  onDragOver: (e: React.DragEvent, id: string) => void
  onDrop: (e: React.DragEvent, targetId: string) => Promise<void>
  onDragEnd: () => void
}

function CategoryActiveBadge({
  isActive,
  onToggle,
  title,
  label,
}: {
  isActive: boolean
  onToggle: (e: React.MouseEvent) => void
  title: string
  label: string
}) {
  return (
    <button
      onClick={onToggle}
      className={cn(
        "text-xs px-2 py-0.5 rounded-full border font-medium transition-colors shrink-0",
        isActive
          ? "bg-success/10 border-success/30 text-success hover:bg-success/15"
          : "bg-muted border-border text-muted-foreground hover:bg-muted-foreground/20",
      )}
      title={title}
    >
      {label}
    </button>
  )
}

function CategoryRowActions({
  category,
  onEdit,
  onDelete,
  editAria,
  editTitle,
  deleteAria,
  deleteTitle,
}: {
  category: CategoryRow
  onEdit: (category: CategoryRow) => void
  onDelete: (category: CategoryRow) => void
  editAria: string
  editTitle: string
  deleteAria: string
  deleteTitle: string
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        onClick={e => { e.stopPropagation(); onEdit(category) }}
        className="inline-flex min-h-11 min-w-11 items-center justify-center opacity-0 transition-opacity pointer-coarse:opacity-100 hover-capable:group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-foreground"
        aria-label={editAria}
        title={editTitle}
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
      <button
        onClick={e => { e.stopPropagation(); onDelete(category) }}
        className="inline-flex min-h-11 min-w-11 items-center justify-center opacity-0 transition-opacity pointer-coarse:opacity-100 hover-capable:group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-destructive/80"
        aria-label={deleteAria}
        title={deleteTitle}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

function CategoryTreeRow({
  category,
  level = 0,
  onEdit,
  onDelete,
  onContextMenu,
  onActiveToggle,
  onRateSave,
  dragProps,
}: {
  category: CategoryRow
  level?: number
  onEdit: (category: CategoryRow) => void
  onDelete: (category: CategoryRow) => void
  onContextMenu: (e: React.MouseEvent, category: CategoryRow) => void
  onActiveToggle: (category: CategoryRow) => Promise<void>
  onRateSave: (id: string, rate: number | null) => Promise<void>
  dragProps: DragProps
}) {
  const { t } = useTranslation(["settings", "common"])
  const [expanded, setExpanded] = React.useState(true)
  const hasChildren = category.children && category.children.length > 0
  const isDragging = dragProps.dragging === category.id
  const isDragOver = dragProps.over === category.id

  return (
    <div className={cn("select-none", isDragging && "opacity-40")}>
      <div
        className={cn(
          "flex items-center gap-2 p-2 rounded-md group transition-colors max-sm:flex-wrap",
          level > 0 && "ml-3 border-l-2 border-border pl-2 sm:ml-6 sm:pl-3",
          isDragOver ? "bg-info/10 ring-1 ring-info/30" : "hover:bg-muted/50",
        )}
        onContextMenu={e => onContextMenu(e, category)}
        draggable
        onDragStart={e => dragProps.onDragStart(e, category.id)}
        onDragOver={e => dragProps.onDragOver(e, category.id)}
        onDrop={e => void dragProps.onDrop(e, category.id)}
        onDragEnd={dragProps.onDragEnd}
      >
        {/* Drag Handle */}
        <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab active:cursor-grabbing shrink-0" />

        {/* Expand / Collapse */}
        <button
          className="flex items-center justify-center w-4 max-sm:min-w-11 h-4 max-sm:min-h-11 text-muted-foreground shrink-0"
          onClick={e => { e.stopPropagation(); setExpanded(v => !v) }}
          aria-label={expanded ? t("labor.categories.tree.collapse") : t("labor.categories.tree.expand")}
          tabIndex={-1}
        >
          {hasChildren ? (
            expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />
          ) : (
            <span className="w-4 h-4" />
          )}
        </button>

        {/* Name – click to edit */}
        <button
          className="min-w-0 flex-1 break-words text-left text-sm font-medium text-foreground hover:text-info max-sm:min-w-[11rem] sm:truncate"
          onClick={() => onEdit(category)}
        >
          {category.name}
        </button>

        {/* Hourly Rate (inline edit) */}
        <InlineRateEditor
          value={category.default_hourly_rate}
          onSave={rate => onRateSave(category.id, rate)}
        />

        {/* is_active Toggle (only shown when inactive to avoid repeated OK-state badges) */}
        {!category.is_active ? (
          <CategoryActiveBadge
            isActive={category.is_active}
            onToggle={e => { e.stopPropagation(); void onActiveToggle(category) }}
            title={t("labor.categories.tree.toggleActiveTitle")}
            label={t("labor.categories.inactive")}
          />
        ) : null}

        {/* Actions */}
        <CategoryRowActions
          category={category}
          onEdit={onEdit}
          onDelete={onDelete}
          editAria={t("labor.categories.tree.editAria", { name: category.name })}
          editTitle={t("labor.categories.tree.editTitle")}
          deleteAria={t("labor.categories.tree.deleteAria", { name: category.name })}
          deleteTitle={t("labor.categories.tree.deleteTitle")}
        />
      </div>

      {/* Children */}
      {expanded && hasChildren && (
        <div>
          {category.children.map(child => (
            <CategoryTreeRow
              key={child.id}
              category={child}
              level={level + 1}
              onEdit={onEdit}
              onDelete={onDelete}
              onContextMenu={onContextMenu}
              onActiveToggle={onActiveToggle}
              onRateSave={onRateSave}
              dragProps={dragProps}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// Members without labor.category.manage see the tree without any edit, drag or add control.
function CategoryReadOnlyRow({ category, level = 0 }: { category: CategoryRow; level?: number }) {
  const { t } = useTranslation(["settings"])
  return (
    <div>
      <div className={cn("flex flex-wrap items-center gap-2 p-2", level > 0 && "ml-3 border-l-2 border-border pl-2 sm:ml-6 sm:pl-3")}>
        <span className="min-w-0 flex-1 break-words text-sm font-medium">{category.name}</span>
        <span className="text-sm text-muted-foreground">
          {category.default_hourly_rate != null ? formatCurrency(category.default_hourly_rate) : t("labor.categories.notSet")}
        </span>
        {!category.is_active ? <span className="text-xs text-muted-foreground">{t("labor.categories.inactive")}</span> : null}
      </div>
      {category.children.map(child => (
        <CategoryReadOnlyRow key={child.id} category={child} level={level + 1} />
      ))}
    </div>
  )
}

function toReadOnlyRows(data: ReturnType<typeof useLaborCategories>["data"]): CategoryRow[] {
  const toRow = (cat: NonNullable<typeof data>["data"][number]): CategoryRow => ({
    id: cat.id,
    name: cat.name,
    description: null,
    sort_order: null,
    parent_id: null,
    default_hourly_rate: (cat.default_hourly_rate as unknown as number | null) ?? null,
    is_active: cat.is_active,
    children: (cat.children ?? []).map(child => ({ ...toRow(child as typeof cat), children: [] })),
  })
  return (data?.data ?? []).map(toRow)
}

function CategoryReadOnlyList() {
  const { t } = useTranslation(["settings"])
  const { data, isLoading } = useLaborCategories()
  const categories = React.useMemo(() => toReadOnlyRows(data), [data])
  return (
    <div className="space-y-4">
      <h3 className="text-lg font-medium">{t("labor.categories.title")}</h3>
      <Card>
        <CardContent className="p-4">
          {isLoading ? (
            <div className="flex items-center justify-center p-8 text-muted-foreground">
              <Loader2 className="animate-spin h-6 w-6 mr-2" /> {t("labor.categories.loading")}
            </div>
          ) : categories.length === 0 ? (
            <div className="text-center p-8 text-muted-foreground">{t("labor.categories.empty")}</div>
          ) : (
            <div className="space-y-0.5" data-testid="labor-categories-read-only">
              {categories.map(cat => (
                <CategoryReadOnlyRow key={cat.id} category={cat} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ── Main Component ─────────────────────────────────────────────────────────

function LaborCategoriesEditor() {
  const { t } = useTranslation(["settings", "common"])
  const { data: categoriesData, isLoading } = useLaborCategories()
  const createMutation = useCreateLaborCategory()
  const updateMutation = useUpdateLaborCategory()
  const deleteMutation = useDeleteLaborCategory()

  // Normalise the raw API response to our internal type (handles nullable quirks)
  const categories: CategoryRow[] = React.useMemo(() => {
    if (!categoriesData?.data) return []
    return categoriesData.data.map(cat => ({
      id: cat.id,
      name: cat.name,
      description: (cat.description as unknown as string | null) ?? null,
      sort_order: (cat.sort_order as unknown as number | null) ?? null,
      parent_id: (cat.parent_id as unknown as string | null) ?? null,
      default_hourly_rate: (cat.default_hourly_rate as unknown as number | null) ?? null,
      is_active: cat.is_active,
      children: (cat.children || []).map(child => ({
        id: child.id,
        name: child.name,
        description: (child.description as unknown as string | null) ?? null,
        sort_order: (child.sort_order as unknown as number | null) ?? null,
        parent_id: (child.parent_id as unknown as string | null) ?? null,
        default_hourly_rate: (child.default_hourly_rate as unknown as number | null) ?? null,
        is_active: child.is_active,
        children: [],
      })),
    }))
  }, [categoriesData])

  // ── Add form ──
  const [addForm, setAddForm] = React.useState<CategoryFormState>(defaultFormState)
  const [isAddPending, setIsAddPending] = React.useState(false)

  // ── Edit dialog ──
  const [editCategory, setEditCategory] = React.useState<CategoryRow | null>(null)
  const [editForm, setEditForm] = React.useState<CategoryFormState>(defaultFormState)
  const [isEditOpen, setIsEditOpen] = React.useState(false)

  // ── Delete dialog ──
  const [deleteTarget, setDeleteTarget] = React.useState<CategoryRow | null>(null)
  const [isDeleteOpen, setIsDeleteOpen] = React.useState(false)

  // ── Context menu ──
  const [contextMenu, setContextMenu] = React.useState<{
    categoryId: string
    categoryName: string
    x: number
    y: number
  } | null>(null)

  // ── Drag state ──
  const [draggingId, setDraggingId] = React.useState<string | null>(null)
  const [dragOverId, setDragOverId] = React.useState<string | null>(null)

  // Flat list for lookups (parent selectors, etc.)
  const flatCategories = React.useMemo(() => {
    const result: CategoryRow[] = []
    categories.forEach(cat => {
      result.push(cat)
      cat.children.forEach(child => result.push(child))
    })
    return result
  }, [categories])

  // Dismiss context menu when clicking anywhere
  React.useEffect(() => {
    const handler = () => setContextMenu(null)
    document.addEventListener("click", handler)
    return () => document.removeEventListener("click", handler)
  }, [])

  // ── Add handler ──
  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!addForm.name.trim()) return
    setIsAddPending(true)
    try {
      await createMutation.mutateAsync({
        name: addForm.name.trim(),
        ...(addForm.description.trim() ? { description: addForm.description.trim() } : {}),
        ...(addForm.sort_order ? { sort_order: parseInt(addForm.sort_order, 10) } : {}),
        ...(addForm.parent_id !== "none" ? { parent_id: addForm.parent_id } : {}),
        ...(addForm.default_hourly_rate ? { default_hourly_rate: parseFloat(addForm.default_hourly_rate) } : {}),
        is_active: addForm.is_active,
      })
      toast.success(t("labor.categories.toast.created"))
      setAddForm(defaultFormState)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("labor.categories.toast.createFailed")))
    } finally {
      setIsAddPending(false)
    }
  }

  // ── Edit handlers ──
  const handleEditOpen = (category: CategoryRow) => {
    setEditCategory(category)
    setEditForm({
      name: category.name,
      description: category.description ?? "",
      sort_order: category.sort_order != null ? String(category.sort_order) : "",
      parent_id: category.parent_id ?? "none",
      default_hourly_rate: category.default_hourly_rate != null ? String(category.default_hourly_rate) : "",
      is_active: category.is_active,
    })
    setIsEditOpen(true)
  }

  const handleEditSave = async () => {
    if (!editCategory || !editForm.name.trim()) return
    try {
      await updateMutation.mutateAsync({
        id: editCategory.id,
        data: {
          name: editForm.name.trim(),
          ...(editForm.description.trim() ? { description: editForm.description.trim() } : { description: "" }),
          ...(editForm.sort_order ? { sort_order: parseInt(editForm.sort_order, 10) } : {}),
          ...(editForm.parent_id !== "none" ? { parent_id: editForm.parent_id } : { parent_id: null }),
          ...(editForm.default_hourly_rate
            ? { default_hourly_rate: parseFloat(editForm.default_hourly_rate) }
            : { default_hourly_rate: null }),
          is_active: editForm.is_active,
        },
      })
      toast.success(t("labor.categories.toast.updated"))
      setIsEditOpen(false)
      setEditCategory(null)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("labor.categories.toast.updateFailed")))
    }
  }

  // ── Context menu / delete handlers ──
  const handleContextMenu = (e: React.MouseEvent, category: CategoryRow) => {
    e.preventDefault()
    setContextMenu({
      categoryId: category.id,
      categoryName: category.name,
      x: e.clientX,
      y: e.clientY,
    })
  }

  const handleDeleteCategory = (category: CategoryRow) => {
    setDeleteTarget(category)
    setIsDeleteOpen(true)
  }

  const handleDeleteClick = () => {
    if (!contextMenu) return
    const found = flatCategories.find(c => c.id === contextMenu.categoryId)
    if (found) {
      handleDeleteCategory(found)
    }
    setContextMenu(null)
  }

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.id)
      toast.success(t("labor.categories.toast.deleted"))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("labor.categories.toast.deleteFailed")))
    } finally {
      setIsDeleteOpen(false)
      setDeleteTarget(null)
    }
  }

  // ── Active toggle ──
  const handleActiveToggle = async (category: CategoryRow) => {
    try {
      await updateMutation.mutateAsync({
        id: category.id,
        data: { is_active: !category.is_active },
      })
      toast.success(
        category.is_active
          ? t("labor.categories.toast.deactivated")
          : t("labor.categories.toast.activated"),
      )
    } catch {
      toast.error(t("labor.categories.toast.statusFailed"))
    }
  }

  // ── Inline rate save ──
  const handleRateSave = async (id: string, rate: number | null) => {
    try {
      await updateMutation.mutateAsync({
        id,
        data: { default_hourly_rate: rate ?? null },
      })
      toast.success(t("labor.categories.toast.rateUpdated"))
    } catch {
      toast.error(t("labor.categories.toast.rateFailed"))
    }
  }

  // ── Drag handlers ──
  const handleDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData("text/plain", id)
    setDraggingId(id)
  }
  const handleDragEnd = () => {
    setDraggingId(null)
    setDragOverId(null)
  }
  const handleDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault()
    setDragOverId(id)
  }

  const handleDrop = async (e: React.DragEvent, targetId: string) => {
    e.preventDefault()
    if (!draggingId || draggingId === targetId) {
      handleDragEnd()
      return
    }

    const draggingCat = flatCategories.find(c => c.id === draggingId)
    const targetCat = flatCategories.find(c => c.id === targetId)

    if (!draggingCat || !targetCat) {
      handleDragEnd()
      return
    }

    // Only allow reordering within the same parent level
    if (draggingCat.parent_id !== targetCat.parent_id) {
      handleDragEnd()
      return
    }

    const list: CategoryRow[] =
      draggingCat.parent_id === null
        ? categories
        : categories.find(c => c.id === draggingCat.parent_id)?.children ?? []

    const fromIdx = list.findIndex(c => c.id === draggingId)
    const toIdx = list.findIndex(c => c.id === targetId)

    if (fromIdx < 0 || toIdx < 0) {
      handleDragEnd()
      return
    }

    const reordered = [...list]
    reordered.splice(fromIdx, 1)
    reordered.splice(toIdx, 0, draggingCat)

    try {
      // Process in chunks of 10 to avoid overwhelming the API with concurrent requests
      const chunkSize = 10
      for (let i = 0; i < reordered.length; i += chunkSize) {
        const chunk = reordered.slice(i, i + chunkSize)
        await Promise.all(
          chunk.map((cat, relIdx) =>
            updateMutation.mutateAsync({
              id: cat.id,
              data: { sort_order: (i + relIdx + 1) * 10 },
            }),
          ),
        )
      }
      toast.success(t("labor.categories.toast.orderUpdated"))
    } catch {
      toast.error(t("labor.categories.toast.orderFailed"))
    }

    handleDragEnd()
  }

  const dragProps: DragProps = {
    dragging: draggingId,
    over: dragOverId,
    onDragStart: handleDragStart,
    onDragOver: handleDragOver,
    onDrop: handleDrop,
    onDragEnd: handleDragEnd,
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      {/* ── Tree ── */}
      <div className="md:col-span-2 space-y-4">
        <div>
          <h3 className="text-lg font-medium">{t("labor.categories.title")}</h3>
        </div>

        <Card>
          <CardContent className="p-4">
            {isLoading ? (
              <div className="flex items-center justify-center p-8 text-muted-foreground">
                <Loader2 className="animate-spin h-6 w-6 mr-2" /> {t("labor.categories.loading")}
              </div>
            ) : categories.length === 0 ? (
              <div className="text-center p-8 text-muted-foreground">
                {t("labor.categories.empty")}
              </div>
            ) : (
              <div className="space-y-0.5">
                {categories.map(cat => (
                  <CategoryTreeRow
                    key={cat.id}
                    category={cat}
                    onEdit={handleEditOpen}
                    onDelete={handleDeleteCategory}
                    onContextMenu={handleContextMenu}
                    onActiveToggle={handleActiveToggle}
                    onRateSave={handleRateSave}
                    dragProps={dragProps}
                  />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Add Category Form ── */}
      <div>
        <Card>
          <CardHeader>
            <CardTitle as="h4" className="flex items-center gap-2">
              <Plus className="h-4 w-4" />
              {t("labor.categories.addDialog.title")}
            </CardTitle>
            <CardDescription>{t("labor.categories.addDialog.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={e => void handleAdd(e)} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="add-category-name" className="text-sm font-medium">
                  {t("labor.categories.addDialog.name")} <span className="text-destructive">*</span>
                </label>
                <Input
                  id="add-category-name"
                  value={addForm.name}
                  onChange={e => setAddForm(f => ({ ...f, name: e.target.value }))}
                  placeholder={t("labor.categories.addDialog.namePlaceholder")}
                  required
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="add-category-description" className="text-sm font-medium">{t("labor.categories.addDialog.descriptionLabel")}</label>
                <Input
                  id="add-category-description"
                  value={addForm.description}
                  onChange={e => setAddForm(f => ({ ...f, description: e.target.value }))}
                  placeholder={t("labor.categories.addDialog.descriptionPlaceholder")}
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="add-category-parent" className="text-sm font-medium">{t("labor.categories.addDialog.parent")}</label>
                <Select
                  value={addForm.parent_id}
                  onValueChange={val => setAddForm(f => ({ ...f, parent_id: val }))}
                >
                  <SelectTrigger id="add-category-parent">
                    <SelectValue placeholder={t("labor.categories.addDialog.parentNone")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("labor.categories.addDialog.parentNone")}</SelectItem>
                    {categories.map(cat => (
                      <SelectItem key={cat.id} value={cat.id}>
                        {cat.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label htmlFor="add-category-rate" className="text-sm font-medium">{t("labor.categories.addDialog.defaultRate")}</label>
                <Input
                  id="add-category-rate"
                  value={addForm.default_hourly_rate}
                  onChange={e => setAddForm(f => ({ ...f, default_hourly_rate: e.target.value }))}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder={t("labor.categories.addDialog.defaultRatePlaceholder")}
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="add-category-sort-order" className="text-sm font-medium">{t("labor.categories.addDialog.sortOrder")}</label>
                <Input
                  id="add-category-sort-order"
                  value={addForm.sort_order}
                  onChange={e => setAddForm(f => ({ ...f, sort_order: e.target.value }))}
                  type="number"
                  min="0"
                  placeholder={t("labor.categories.addDialog.sortOrderPlaceholder")}
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{t("labor.categories.addDialog.active")}</span>
                <button
                  type="button"
                  onClick={() => setAddForm(f => ({ ...f, is_active: !f.is_active }))}
                  className={cn(
                    "text-xs px-3 py-1 rounded-full border font-medium transition-colors",
                    addForm.is_active
                      ? "bg-success/10 border-success/30 text-success hover:bg-success/15"
                      : "bg-muted border-border text-muted-foreground hover:bg-muted-foreground/20",
                  )}
                  aria-label={t("labor.categories.addDialog.activeAria", {
                    state: addForm.is_active
                      ? t("labor.categories.addDialog.stateOn")
                      : t("labor.categories.addDialog.stateOff"),
                  })}
                >
                  {addForm.is_active ? t("labor.categories.active") : t("labor.categories.inactive")}
                </button>
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={isAddPending || createMutation.isPending || !addForm.name.trim()}
              >
                {(isAddPending || createMutation.isPending) && (
                  <Loader2 className="animate-spin mr-2 h-4 w-4" />
                )}
                <Plus className="mr-2 h-4 w-4" />
                {t("labor.categories.addDialog.submit")}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* ── Context Menu ── */}
      {contextMenu && (
        <div
          className="fixed z-50 bg-card border rounded-md shadow-lg py-1 min-w-[130px]"
          style={{ top: contextMenu.y, left: contextMenu.x }}
        >
          <button
            type="button"
            className="w-full px-3 py-1.5 text-sm text-left text-destructive hover:bg-destructive/10 hover:text-destructive/80"
            onClick={handleDeleteClick}
          >
            {t("labor.categories.contextDelete")}
          </button>
        </div>
      )}

      {/* ── Edit Dialog ── */}
      <AlertDialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("labor.categories.editDialog.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              <SafeTrans
                t={t}
                i18nKey="labor.categories.editDialog.description"
                values={{ name: editCategory?.name ?? "" }}
                components={{ strong: <strong /> }}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <label htmlFor="edit-category-name" className="text-sm font-medium">
                {t("labor.categories.addDialog.name")} <span className="text-destructive">*</span>
              </label>
              <Input
                id="edit-category-name"
                value={editForm.name}
                onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))}
                required
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="edit-category-description" className="text-sm font-medium">{t("labor.categories.addDialog.descriptionLabel")}</label>
              <Input
                id="edit-category-description"
                value={editForm.description}
                onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))}
                placeholder={t("labor.categories.addDialog.descriptionPlaceholder")}
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="edit-category-parent" className="text-sm font-medium">{t("labor.categories.addDialog.parent")}</label>
              <Select
                value={editForm.parent_id}
                onValueChange={val => setEditForm(f => ({ ...f, parent_id: val }))}
              >
                <SelectTrigger id="edit-category-parent">
                  <SelectValue placeholder={t("labor.categories.addDialog.parentNone")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("labor.categories.addDialog.parentNone")}</SelectItem>
                  {categories
                    .filter(cat => cat.id !== editCategory?.id)
                    .map(cat => (
                      <SelectItem key={cat.id} value={cat.id}>
                        {cat.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label htmlFor="edit-category-rate" className="text-sm font-medium">{t("labor.categories.addDialog.defaultRate")}</label>
              <Input
                id="edit-category-rate"
                value={editForm.default_hourly_rate}
                onChange={e => setEditForm(f => ({ ...f, default_hourly_rate: e.target.value }))}
                type="number"
                step="0.01"
                min="0"
                placeholder={t("labor.categories.addDialog.defaultRatePlaceholder")}
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="edit-category-sort-order" className="text-sm font-medium">{t("labor.categories.addDialog.sortOrder")}</label>
              <Input
                id="edit-category-sort-order"
                value={editForm.sort_order}
                onChange={e => setEditForm(f => ({ ...f, sort_order: e.target.value }))}
                type="number"
                min="0"
                placeholder={t("labor.categories.addDialog.sortOrderPlaceholder")}
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{t("labor.categories.addDialog.active")}</span>
              <button
                type="button"
                onClick={() => setEditForm(f => ({ ...f, is_active: !f.is_active }))}
                className={cn(
                  "text-xs px-3 py-1 rounded-full border font-medium transition-colors",
                  editForm.is_active
                    ? "bg-success/10 border-success/30 text-success hover:bg-success/15"
                    : "bg-muted border-border text-muted-foreground hover:bg-muted-foreground/20",
                )}
                aria-label={t("labor.categories.addDialog.activeAria", {
                  state: editForm.is_active
                    ? t("labor.categories.addDialog.stateOn")
                    : t("labor.categories.addDialog.stateOff"),
                })}
              >
                {editForm.is_active ? t("labor.categories.active") : t("labor.categories.inactive")}
              </button>
            </div>
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleEditSave()}
              disabled={updateMutation.isPending || !editForm.name.trim()}
            >
              {updateMutation.isPending && <Loader2 className="animate-spin mr-2 h-4 w-4" />}
              {t("labor.categories.editDialog.submit")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Delete Confirmation Dialog ── */}
      <AlertDialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("labor.categories.deleteDialog.title")}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                <p>
                  <SafeTrans
                    t={t}
                    i18nKey="labor.categories.deleteDialog.description"
                    values={{ name: deleteTarget?.name ?? "" }}
                    components={{ strong: <strong /> }}
                  />
                </p>
                {deleteTarget && deleteTarget.children.length > 0 && (
                  <p className="mt-2 text-warning">
                    {t("labor.categories.deleteDialog.childrenWarning", {
                      count: deleteTarget.children.length,
                    })}
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleDeleteConfirm()}
              className="bg-destructive hover:bg-destructive/90"
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending && <Loader2 className="animate-spin mr-2 h-4 w-4" />}
              {t("labor.categories.deleteDialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** Members with labor.category.manage edit the tree; everyone else reads it. */
export function LaborCategoriesTab() {
  const canManage = can(useAccess(), "labor.category.manage")
  return canManage ? <LaborCategoriesEditor /> : <CategoryReadOnlyList />
}
