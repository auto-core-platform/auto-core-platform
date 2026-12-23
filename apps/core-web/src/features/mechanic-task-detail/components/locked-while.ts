/**
 * AUT-3187: a confirmed action first saves the notes and is sent afterwards. "Abbrechen" and Escape
 * could not stop it anymore, so they are locked while `locked` is true.
 */
export function lockedWhile(locked: boolean, onOpenChange: (open: boolean) => void) {
  return (open: boolean) => {
    if (!locked) onOpenChange(open)
  }
}
