/** Input ref: a link from another page ends here. The form loads after the navigation, so focus on mount. */
export function focusIfLinked(node: HTMLInputElement | null) {
  if (!node || window.location.hash !== `#${node.id}`) return
  node.scrollIntoView?.({ block: 'center' })
  node.focus()
}
