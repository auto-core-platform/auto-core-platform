/**
 * The second press of a double click, or a press made before the row showed its last change (a busy page answers late):
 * the user has not seen the row open yet, so it must not close it again. Presses of the keyboard have `detail` 0.
 */
export function isRepeatedClick(click: { detail: number; timeStamp: number }, changedAt: number): boolean {
  return click.detail > 1 || (click.detail === 1 && click.timeStamp < changedAt)
}

/** Controls inside a row keep their own click; only a click on plain row content acts on the row. */
export const ROW_CLICK_IGNORE =
  'a, button, input, select, textarea, label, [role="button"], [role="checkbox"], [role="combobox"], [contenteditable="true"]'
