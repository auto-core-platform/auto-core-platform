import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { getErrorMessage } from '@/lib/error-utils'
import { collectVisibleTourIds, waitForTourElement, type TourHighlighter } from './demo-agent-highlight'
import { clickTourAnchor, fillTourAnchor } from './demo-agent-interact'
import {
  clickControl,
  drawSignature,
  fillControl,
  listControlsText,
  readScreenText,
  scrollPage,
  selectOption,
} from './demo-agent-controls'
import { demoBookingUrl, DEMO_OTP_CODE } from './demo-agent-booking'
import type { DemoBackgroundPick } from './demo-agent-api'
import { DEMO_TOUR_STATIONS, opensInMechanicTab, resolveDemoRoute, type DemoIds } from './demo-agent-routes'

const NAVIGATION_SETTLE_MS = 150
/** Demo tenants are Austrian workshops; the planner date only has to hit the booked day. */
const PLANNER_DEMO_TIMEZONE = 'Europe/Vienna'
const CLICK_SETTLE_MS = 300
const FILL_SETTLE_MS = 400
const INTERACTION_WAIT_MS = 3000
// A highlight stays up before the tool returns, so the agent cannot jump to the next step while the audience still reads it.
const HIGHLIGHT_MIN_DWELL_MS = 3500
const HIGHLIGHT_MAX_DWELL_MS = 8000
const HIGHLIGHT_MS_PER_CHAR = 45

export function highlightDwellMs(title: string | undefined, description: string | undefined): number {
  const chars = (title?.length ?? 0) + (description?.length ?? 0)
  return Math.min(HIGHLIGHT_MAX_DWELL_MS, Math.max(HIGHLIGHT_MIN_DWELL_MS, chars * HIGHLIGHT_MS_PER_CHAR))
}
// The booking request list needs about 350 characters per request; this reads about a dozen of them.
const READ_TEXT_MAX_CHARS = 4500

type ToolDeps = {
  highlighter: TourHighlighter
  getDemoIds: () => DemoIds | null
  navigate: (path: string) => void
  currentRoute: () => string
  /** Shows the booking QR overlay for this URL, or hides it with null. */
  setBookingQrUrl: (url: string | null) => void
  /** Loads fresh demo ids from the API (e.g. after a booking was accepted). */
  refreshDemoIds: () => Promise<DemoIds>
  openInNewTab: (path: string) => void
  /** Only a mechanic profile may open /mechanic pages; everyone else is redirected to the dashboard. */
  canOpenMechanicView: () => boolean
  /** Picks the order's in-stock parts into a staging tote without leaving the page. */
  pickPartsInBackground: (orderId: string) => Promise<DemoBackgroundPick | null>
  /** Reloads the data the open page shows, after a change made outside its own forms. */
  refreshPageData: () => void
  /** Whether the agent's voice is playing right now. */
  isAgentSpeaking: () => boolean
}

function readString(parameters: Record<string, unknown>, key: string): string {
  const value = parameters[key]
  return typeof value === 'string' ? value : ''
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

// The tool call can arrive before the audio of the sentence in front of it starts, hence the short lead-in.
const SPEECH_LEAD_IN_MS = 300
const SPEECH_MAX_WAIT_MS = 12000
const SPEECH_TAIL_MS = 250

export async function waitForSpeechEnd(isSpeaking: () => boolean): Promise<void> {
  await wait(SPEECH_LEAD_IN_MS)
  if (!isSpeaking()) return
  const started = Date.now()
  while (isSpeaking() && Date.now() - started < SPEECH_MAX_WAIT_MS) await wait(100)
  await wait(SPEECH_TAIL_MS)
}

const visibleTourIdsText = () => collectVisibleTourIds().join(', ') || 'none'

/** The planner opens on today; after a live booking it opens on the booked day, so the new order is visible. */
export function withBookingDay(path: string, ids: DemoIds | null): string {
  if (path !== '/workshop/planner' || !ids?.latestBookingStartAt) return path
  const start = new Date(ids.latestBookingStartAt)
  if (Number.isNaN(start.getTime())) return path
  return `${path}?date=${formatLocalDate(start, PLANNER_DEMO_TIMEZONE)}&view=day`
}

/** The click path from a SCHEDULED booking order to the check-in, told to the agent when it tries to skip it. */
const SCHEDULED_INTAKE_STEPS = (plate: string | null) =>
  `Go through the intake instead: navigateTo /workshop/intake, fillField intake-search-input with "${plate ?? 'the booking plate'}", ` +
  'clickElement intake-first-result-action ("Termin annehmen"). In the dialog: fill every intake-customer-… field that is shown (first_name, last_name, company_name, ' +
  'address_street, address_zip, address_city; online customers often lack them) and clickElement intake-customer-save; ' +
  'fillField intake-odometer (e.g. 48250) and intake-fuel (e.g. 60); clickElement intake-scheduled-take if it is shown; then clickElement intake-create-order. ' +
  'The check-in opens by itself.'

/**
 * The client tools of the ElevenLabs demo agent. Results are plain text for the agent;
 * a tool never throws, so a failed step does not end the conversation.
 */
export function createDemoAgentClientTools({
  highlighter,
  getDemoIds,
  navigate,
  currentRoute,
  setBookingQrUrl,
  refreshDemoIds,
  openInNewTab,
  canOpenMechanicView,
  pickPartsInBackground,
  refreshPageData,
  isAgentSpeaking,
}: ToolDeps) {
  /** A booked appointment is SCHEDULED: check-in only works after "Termin annehmen" in the intake dialog. */
  const scheduledCheckInBlock = async (path: string): Promise<string | null> => {
    if (!path.endsWith('/check-in')) return null
    const current = getDemoIds()
    if (!current?.latestBookingOrderId || !path.includes(current.latestBookingOrderId)) return null
    const ids = current.latestBookingOrderStatus === 'SCHEDULED' ? await refreshDemoIds().catch(() => current) : current
    if (ids.latestBookingOrderStatus !== 'SCHEDULED') return null
    return `Navigation refused: the order is still SCHEDULED, so check-in would fail. ${SCHEDULED_INTAKE_STEPS(ids.latestBookingPlate)}`
  }

  const tools = {
    navigateTo: async (parameters: Record<string, unknown>): Promise<string> => {
      const requested = readString(parameters, 'route')
      const resolved = resolveDemoRoute(requested, getDemoIds())
      if (resolved.kind === 'invalid') {
        return `Navigation failed: ${resolved.reason} Current route: ${currentRoute()}.`
      }
      const blocked = await scheduledCheckInBlock(resolved.path)
      if (blocked) return blocked
      highlighter.clear()
      if (opensInMechanicTab(resolved.path)) {
        if (!canOpenMechanicView()) {
          return 'The mechanic tablet view only opens for a user with a mechanic profile; this user would land on the dashboard, so no tab was opened. Describe the mechanic tablet in words (own task queue, start and stop times, photos, parts requests) or ask the presenter to show it on a tablet signed in as a mechanic.'
        }
        openInNewTab(resolved.path)
        return `Opened the mechanic tablet view ${resolved.path} in a new browser tab. Its elements cannot be highlighted from here; describe it while the presenter shows that tab.`
      }
      const path = withBookingDay(resolved.path, getDemoIds())
      navigate(path)
      await wait(NAVIGATION_SETTLE_MS)
      return resolved.usedFallback
        ? `Navigated to ${resolved.path}. The tenant has no matching demo record for ${requested}, so the list view is shown instead.`
        : `Navigated to ${path}.`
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
      await wait(highlightDwellMs(title, description))
      return `Highlighted ${tourId} on route ${currentRoute()}. It stays visible; explain it now before the next step.`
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

    readElementText: async (parameters: Record<string, unknown>): Promise<string> => {
      const targetId = readString(parameters, 'targetId')
      if (!targetId) return 'No targetId was given. Call getCurrentContext to see the visible tour ids.'
      const anchor = await waitForTourElement(targetId, INTERACTION_WAIT_MS)
      if (!anchor) {
        return `Element data-tour="${targetId}" was not found on route ${currentRoute()}. Visible tour ids: ${visibleTourIdsText()}.`
      }
      const text = (anchor instanceof HTMLElement ? anchor.innerText : (anchor.textContent ?? ''))
        .replace(/\s+/g, ' ')
        .trim()
      return text ? text.slice(0, READ_TEXT_MAX_CHARS) : `${targetId} shows no text.`
    },

    // Generic control by visible label: anything a presenter could click, also without a data-tour anchor.
    listControls: (parameters: Record<string, unknown>): string =>
      `Route ${currentRoute()}.\n${listControlsText(readString(parameters, 'filter'))}`,

    clickControl: async (parameters: Record<string, unknown>): Promise<string> => {
      const control = readString(parameters, 'control')
      if (!control) return 'No control was given. Call listControls to see the controls.'
      const result = await clickControl(control, highlighter)
      await wait(CLICK_SETTLE_MS)
      return `${result} Current route: ${currentRoute()}.`
    },

    fillControl: async (parameters: Record<string, unknown>): Promise<string> => {
      const control = readString(parameters, 'control')
      if (!control) return 'No field was given. Call listControls to see the fields.'
      const result = await fillControl(control, readString(parameters, 'value'), highlighter)
      await wait(FILL_SETTLE_MS)
      return result
    },

    selectOption: async (parameters: Record<string, unknown>): Promise<string> => {
      const result = await selectOption(
        readString(parameters, 'control'),
        readString(parameters, 'option'),
        highlighter,
      )
      await wait(CLICK_SETTLE_MS)
      return result
    },

    readScreen: (): string => readScreenText(),

    drawSignature: (parameters: Record<string, unknown>): Promise<string> =>
      drawSignature(readString(parameters, 'control'), highlighter),

    scrollPage: async (parameters: Record<string, unknown>): Promise<string> =>
      scrollPage(readString(parameters, 'direction'), readString(parameters, 'target'), highlighter),

    showBookingQr: (): string => {
      const slug = getDemoIds()?.bookingSlug
      if (!slug) {
        return 'Online booking is not enabled for this tenant, so there is no booking page to show.'
      }
      const url = demoBookingUrl(slug)
      highlighter.clear()
      setBookingQrUrl(url)
      return `The QR code for ${url} is shown full screen. Colleagues confirm their booking with the code ${DEMO_OTP_CODE}.`
    },

    hideBookingQr: (): string => {
      setBookingQrUrl(null)
      return 'QR code hidden.'
    },

    refreshDemoData: async (): Promise<string> => {
      try {
        const ids = await refreshDemoIds()
        if (!ids.latestBookingOrderId)
          return 'Demo data refreshed. No order from an accepted online booking exists yet.'
        const intakeHint =
          ids.latestBookingOrderStatus === 'SCHEDULED' ? ` ${SCHEDULED_INTAKE_STEPS(ids.latestBookingPlate)}` : ''
        return `Demo data refreshed. :demo order routes now use the order from the newest accepted booking (${ids.latestBookingOrderId}, status ${ids.latestBookingOrderStatus ?? 'unknown'}, plate ${ids.latestBookingPlate ?? 'unknown'}).${intakeHint}`
      } catch {
        return 'Demo data could not be refreshed. The previous ids stay in use.'
      }
    },

    // The parts store picks while the presenter keeps talking: no page change, no drawer.
    pickPartsInBackground: async (): Promise<string> => {
      const fromRoute = /^\/workshop\/orders\/([0-9a-f-]{36})/i.exec(currentRoute())?.[1]
      const orderId = fromRoute ?? getDemoIds()?.workshopOrderId
      if (!orderId) return 'No work order is open and no demo order is known. Open the order first.'
      try {
        const result = await pickPartsInBackground(orderId)
        refreshPageData()
        if (!result) return 'The order has no part lines to pick (only labour). Nothing to stage.'
        if (!result.lineCount)
          return `No part could be picked: ${result.shortageLineCount} line(s) have no stock at this site.`
        const shortage = result.shortageLineCount
          ? ` ${result.shortageLineCount} line(s) stay open for lack of stock.`
          : ''
        return `Picked ${result.lineCount} part line(s) in the background into staging tote ${result.toteCode ?? 'the suggested tote'}.${shortage}`
      } catch (error) {
        refreshPageData()
        return `Background picking failed: ${getErrorMessage(error, 'unknown error')}. Carry on with the order; picking is not needed to invoice.`
      }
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
        latestBookingOrderStatus: getDemoIds()?.latestBookingOrderStatus ?? null,
        latestBookingPlate: getDemoIds()?.latestBookingPlate ?? null,
        // Lets the agent pick real routes and anchors instead of guessing them.
        tourStations: DEMO_TOUR_STATIONS,
      }),
  }

  // Visible actions wait until the agent has finished its sentence, so the screen never runs ahead of the voice.
  const SPEECH_SYNCED: (keyof typeof tools)[] = [
    'navigateTo',
    'clickElement',
    'fillField',
    'clickControl',
    'fillControl',
    'selectOption',
    'drawSignature',
    'scrollPage',
    'pickPartsInBackground',
  ]
  const synced = { ...tools }
  for (const name of SPEECH_SYNCED) {
    const run = tools[name] as (parameters: Record<string, unknown>) => Promise<string>
    ;(synced as Record<string, unknown>)[name] = async (parameters: Record<string, unknown>) => {
      await waitForSpeechEnd(isAgentSpeaking)
      return run(parameters)
    }
  }
  return synced
}

export type DemoAgentSessionBridge = {
  getDemoIds: () => DemoIds | null
  setDemoIds: (ids: DemoIds | null) => void
  navigate: (path: string) => void
  setNavigate: (navigate: (path: string) => void) => void
  isSpeaking: () => boolean
  setSpeaking: (speaking: boolean) => void
}

/** Latest demo ids and router navigate for the client tools, which outlive a single render. */
export function createDemoAgentSessionBridge(): DemoAgentSessionBridge {
  let demoIds: DemoIds | null = null
  let navigateTo: (path: string) => void = () => undefined
  let speaking = false
  return {
    isSpeaking: () => speaking,
    setSpeaking: (next) => {
      speaking = next
    },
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
