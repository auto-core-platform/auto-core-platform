import { collectVisibleTourIds, waitForTourElement, type TourHighlighter } from './demo-agent-highlight'
import { clickTourAnchor, fillTourAnchor } from './demo-agent-interact'
import { DEMO_TOUR_STATIONS, resolveDemoRoute, type DemoIds } from './demo-agent-routes'

const NAVIGATION_SETTLE_MS = 150
const CLICK_SETTLE_MS = 300
const FILL_SETTLE_MS = 400
const INTERACTION_WAIT_MS = 3000

type ToolDeps = {
  highlighter: TourHighlighter
  getDemoIds: () => DemoIds | null
  navigate: (path: string) => void
  currentRoute: () => string
}

function readString(parameters: Record<string, unknown>, key: string): string {
  const value = parameters[key]
  return typeof value === 'string' ? value : ''
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

const visibleTourIdsText = () => collectVisibleTourIds().join(', ') || 'none'

/**
 * The client tools of the ElevenLabs demo agent. Results are plain text for the agent;
 * a tool never throws, so a failed step does not end the conversation.
 */
export function createDemoAgentClientTools({ highlighter, getDemoIds, navigate, currentRoute }: ToolDeps) {
  return {
    navigateTo: async (parameters: Record<string, unknown>): Promise<string> => {
      const requested = readString(parameters, 'route')
      const resolved = resolveDemoRoute(requested, getDemoIds())
      if (resolved.kind === 'invalid') {
        return `Navigation failed: ${resolved.reason} Current route: ${currentRoute()}.`
      }
      highlighter.clear()
      navigate(resolved.path)
      await wait(NAVIGATION_SETTLE_MS)
      return resolved.usedFallback
        ? `Navigated to ${resolved.path}. The tenant has no matching demo record for ${requested}, so the list view is shown instead.`
        : `Navigated to ${resolved.path}.`
    },

    highlightElement: async (parameters: Record<string, unknown>): Promise<string> => {
      const tourId = readString(parameters, 'tourId')
      const title = readString(parameters, 'title')
      const description = readString(parameters, 'description')
      highlighter.clear()
      if (!tourId) {
        return 'No tourId was given. Call getCurrentContext to see the available tour ids.'
      }
      const element = await waitForTourElement(tourId)
      if (!element) {
        return `Element data-tour="${tourId}" was not found on route ${currentRoute()}. Visible tour ids: ${visibleTourIdsText()}.`
      }
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
      highlighter.highlight(element, { title, description })
      return `Highlighted ${tourId} on route ${currentRoute()}.`
    },

    // Only elements we marked with data-tour can be clicked or filled, never arbitrary selectors.
    clickElement: async (parameters: Record<string, unknown>): Promise<string> => {
      const targetId = readString(parameters, 'targetId')
      if (!targetId) return 'No targetId was given. Call getCurrentContext to see the visible tour ids.'
      highlighter.clear()
      const anchor = await waitForTourElement(targetId, INTERACTION_WAIT_MS)
      if (!anchor) {
        return `Element data-tour="${targetId}" was not found on route ${currentRoute()}. Visible tour ids: ${visibleTourIdsText()}.`
      }
      const refusal = await clickTourAnchor(anchor, highlighter)
      if (refusal) return `Could not click ${targetId}: ${refusal}.`
      await wait(CLICK_SETTLE_MS)
      return `Clicked ${targetId}. Current route: ${currentRoute()}. Visible tour ids now: ${visibleTourIdsText()}.`
    },

    fillField: async (parameters: Record<string, unknown>): Promise<string> => {
      const targetId = readString(parameters, 'targetId')
      const value = readString(parameters, 'value')
      if (!targetId) return 'No targetId was given. Call getCurrentContext to see the visible tour ids.'
      highlighter.clear()
      const anchor = await waitForTourElement(targetId, INTERACTION_WAIT_MS)
      if (!anchor) {
        return `Element data-tour="${targetId}" was not found on route ${currentRoute()}. Visible tour ids: ${visibleTourIdsText()}.`
      }
      const refusal = await fillTourAnchor(anchor, value)
      if (refusal) return `Could not fill ${targetId}: ${refusal}.`
      await wait(FILL_SETTLE_MS)
      return `Typed "${value}" into ${targetId}. Visible tour ids now: ${visibleTourIdsText()}.`
    },

    clearHighlight: (): string => {
      highlighter.clear()
      return 'Highlight removed.'
    },

    getCurrentContext: (): string =>
      JSON.stringify({
        currentRoute: currentRoute(),
        visibleTourIds: collectVisibleTourIds(),
        demoLicensePlate: getDemoIds()?.demoLicensePlate ?? null,
        // Lets the agent pick real routes and anchors instead of guessing them.
        tourStations: DEMO_TOUR_STATIONS,
      }),
  }
}

export type DemoAgentSessionBridge = {
  getDemoIds: () => DemoIds | null
  setDemoIds: (ids: DemoIds | null) => void
  navigate: (path: string) => void
  setNavigate: (navigate: (path: string) => void) => void
}

/** Latest demo ids and router navigate for the client tools, which outlive a single render. */
export function createDemoAgentSessionBridge(): DemoAgentSessionBridge {
  let demoIds: DemoIds | null = null
  let navigateTo: (path: string) => void = () => undefined
  return {
    getDemoIds: () => demoIds,
    setDemoIds: (ids) => {
      demoIds = ids
    },
    navigate: (path) => navigateTo(path),
    setNavigate: (navigate) => {
      navigateTo = navigate
    },
  }
}
