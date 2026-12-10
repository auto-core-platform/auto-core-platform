import * as React from "react"

const MOBILE_BREAKPOINT = 768

/** True while the viewport is narrower than `breakpoint` px. */
export function useIsBelowWidth(breakpoint: number = MOBILE_BREAKPOINT) {
  const [below, setBelow] = React.useState(() => window.innerWidth < breakpoint)

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${breakpoint - 1}px)`)
    const onChange = () => {
      setBelow(window.innerWidth < breakpoint)
    }
    mql.addEventListener("change", onChange)
    setBelow(window.innerWidth < breakpoint)
    return () => mql.removeEventListener("change", onChange)
  }, [breakpoint])

  return below
}

export function useIsMobile() {
  return useIsBelowWidth(MOBILE_BREAKPOINT)
}
