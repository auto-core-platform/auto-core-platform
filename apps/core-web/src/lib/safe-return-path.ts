/** Same-origin in-app target for a `returnTo` query value, or undefined (blocks `//x`, `/\x`, tab tricks, absolute URLs). */
export function safeReturnPath(value: string | null, origin: string = window.location.origin): string | undefined {
    if (!value || !value.startsWith('/')) return undefined
    try {
        const url = new URL(value, origin)
        if (url.origin !== origin) return undefined
        return `${url.pathname}${url.search}${url.hash}`
    } catch {
        return undefined
    }
}
