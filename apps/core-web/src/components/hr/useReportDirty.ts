import * as React from 'react'

/** Tells the parent whether a form holds unsaved input; reports clean again when it unmounts. */
export function useReportDirty(dirty: boolean, onDirtyChange?: (dirty: boolean) => void) {
  React.useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  React.useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])
}
