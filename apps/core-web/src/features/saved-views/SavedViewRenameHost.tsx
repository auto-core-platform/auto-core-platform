import { lazy, Suspense } from 'react'
import { useSavedViews } from '@/features/saved-views/SavedViewsProvider'

const SavedViewRenameDialog = lazy(() =>
  import('./SavedViewRenameDialog').then((m) => ({ default: m.SavedViewRenameDialog })),
)

/** The one rename dialog of the app shell, opened from the toolbar menu and from Cmd+K. */
export function SavedViewRenameHost() {
  const { renamingView, cancelRename } = useSavedViews()
  return renamingView ? (
    <Suspense fallback={null}>
      <SavedViewRenameDialog key={renamingView.id} view={renamingView} onClose={cancelRename} />
    </Suspense>
  ) : null
}
