import * as React from "react"

const MOBILE_BREAKPOINT = 768

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState(() => window.innerWidth < MOBILE_BREAKPOINT)

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    }
    mql.addEventListener("change", onChange)
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return !!isMobile
}

const TABLET_QUERY = "(min-width: 768px) and (max-width: 1023px)"

function subscribeTabletViewport(onChange: () => void) {
  const mql = window.matchMedia(TABLET_QUERY)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}

/** True from 768 to 1023 px (tablets), where lists drop their lower-priority columns by default. */
export function useIsTabletViewport() {
  return React.useSyncExternalStore(
    subscribeTabletViewport,
    () => window.matchMedia(TABLET_QUERY).matches,
    () => false,
  )
}
