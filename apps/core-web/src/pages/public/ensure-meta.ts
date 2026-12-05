/** Adds a <meta> tag to the head and returns the cleanup that removes it again. */
export function ensureMeta(name: string, content: string): () => void {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  const created = !element
  if (!element) {
    element = document.createElement('meta')
    element.name = name
    document.head.appendChild(element)
  }
  const previous = element.content
  element.content = content
  return () => {
    if (created) element?.remove()
    else if (element) element.content = previous
  }
}
