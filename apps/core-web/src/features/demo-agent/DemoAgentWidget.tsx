import * as React from 'react'
import { ConversationProvider, useConversation } from '@elevenlabs/react'
import { MessageCircleQuestionMark, Mic, MicOff, PhoneOff, Sparkles, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { isMechanicProfile } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/api/api-error'
import { getHttpErrorStatus } from '@/lib/error-utils'
import { cn } from '@/lib/utils'
import { createDemoAgentSession, fetchDemoAgentIds, pickOrderPartsInBackground } from './demo-agent-api'
import { DemoAgentBookingQr } from './DemoAgentBookingQr'
import { createTourHighlighter } from './demo-agent-highlight'
import { isDemoAgentHiddenPath } from './demo-agent-routes'
import { createDemoAgentClientTools, createDemoAgentSessionBridge } from './demo-agent-tools'

/** Spoken by the agent, so it stays in German whatever the UI language is. */
const FIRST_MESSAGES = {
  guided:
    'Hallo zusammen! Heute spielen wir einen echten Werkstattauftrag live durch – und zwar mit euren eigenen Terminen. Holt kurz eure Handys raus: Ich zeige euch gleich einen QR-Code, über den ihr euch einen Termin buchen könnt. Bereit?',
  qa: 'Hallo zusammen! Ich bin euer Guide für die Auto Core Platform. Stellt mir einfach direkt eure Fragen – ich springe dabei auch live in die passenden Bereiche der App.',
} as const

type DemoMode = keyof typeof FIRST_MESSAGES

function currentRoute(): string {
  return `${window.location.pathname}${window.location.search}`
}

function DemoAgentPanel() {
  const { t } = useTranslation('common')
  const navigate = useNavigate()
  const [bridge] = React.useState(createDemoAgentSessionBridge)
  const [highlighter] = React.useState(createTourHighlighter)
  const [micMuted, setMicMuted] = React.useState(false)
  const [starting, setStarting] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [bookingQrUrl, setBookingQrUrl] = React.useState<string | null>(null)
  const mechanicView = isMechanicProfile(useAccess())
  const queryClient = useQueryClient()

  React.useEffect(() => {
    bridge.setNavigate((path) => {
      void navigate(path)
    })
  }, [bridge, navigate])

  const clientTools = React.useMemo(
    () =>
      createDemoAgentClientTools({
        highlighter,
        getDemoIds: bridge.getDemoIds,
        navigate: bridge.navigate,
        currentRoute,
        setBookingQrUrl,
        refreshDemoIds: async () => {
          const ids = await fetchDemoAgentIds()
          // Once a booking was accepted during the demo, its order is the one the agent plays through.
          const next = {
            ...ids,
            workshopOrderId: ids.latestBookingOrderId ?? ids.workshopOrderId,
            demoLicensePlate: ids.latestBookingPlate ?? ids.demoLicensePlate,
          }
          bridge.setDemoIds(next)
          return next
        },
        canOpenMechanicView: () => mechanicView,
        pickPartsInBackground: pickOrderPartsInBackground,
        isAgentSpeaking: bridge.isSpeaking,
        refreshPageData: () => {
          void queryClient.invalidateQueries()
        },
        openInNewTab: (path) => {
          window.open(path, '_blank', 'noopener')
        },
      }),
    [bridge, highlighter, mechanicView, queryClient],
  )

  const conversation = useConversation({
    clientTools,
    micMuted,
    onDisconnect: (details) => {
      highlighter.clear()
      setBookingQrUrl(null)
      setMicMuted(false)
      if (details.reason === 'error') {
        setError(t('demoAgent.errors.connection'))
      }
    },
    onError: () => {
      setError(t('demoAgent.errors.connection'))
    },
  })

  React.useEffect(() => () => highlighter.clear(), [highlighter])

  const start = async (mode: DemoMode) => {
    setError(null)
    setStarting(true)
    try {
      try {
        const probe = await navigator.mediaDevices.getUserMedia({
          audio: true,
        })
        // The SDK opens its own stream; the probe only asks for permission up front.
        probe.getTracks().forEach((track) => track.stop())
      } catch {
        setError(t('demoAgent.errors.microphone'))
        return
      }

      const session = await createDemoAgentSession()
      bridge.setDemoIds(session.demoIds)
      conversation.startSession({
        conversationToken: session.conversationToken,
        connectionType: 'webrtc',
        overrides: { agent: { firstMessage: FIRST_MESSAGES[mode] } },
      })
    } catch (sessionError) {
      setError(
        getHttpErrorStatus(sessionError) === 503
          ? t('demoAgent.errors.notConfigured')
          : getErrorMessage(sessionError, t('demoAgent.errors.session')),
      )
    } finally {
      setStarting(false)
    }
  }

  const end = () => {
    highlighter.clear()
    setBookingQrUrl(null)
    conversation.endSession()
    setMicMuted(false)
  }

  // The client tools read it to wait until the agent has finished its sentence.
  React.useEffect(() => {
    bridge.setSpeaking(conversation.isSpeaking)
  }, [bridge, conversation.isSpeaking])

  const connected = conversation.status === 'connected'
  const busy = starting || conversation.status === 'connecting'

  return (
    <>
      {bookingQrUrl ? <DemoAgentBookingQr url={bookingQrUrl} onClose={() => setBookingQrUrl(null)} /> : null}
      <div
        className="fixed right-5 bottom-[calc(var(--phone-nav-h,0px)+1.25rem)] z-50 flex max-w-[calc(100vw-2.5rem)] flex-col items-end gap-2 print:hidden"
        data-testid="demo-agent-widget"
        data-demo-agent-widget=""
      >
        {error ? (
          <div
            role="alert"
            className="flex max-w-sm items-start gap-2 rounded-md border border-destructive/50 bg-background py-2 pr-1 pl-3 text-sm text-destructive shadow-md"
          >
            <span className="pt-1.5">{error}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t('demoAgent.dismissError')}
              onClick={() => setError(null)}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ) : null}

        <div
          role="group"
          aria-label={t('demoAgent.label')}
          className="flex items-center gap-1.5 rounded-full border bg-background/95 p-1.5 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-background/80"
        >
          {connected ? (
            <>
              <span className="flex items-center gap-2 px-2 text-sm text-muted-foreground" aria-live="polite">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-2 rounded-full',
                    conversation.isSpeaking ? 'animate-pulse bg-primary' : 'bg-muted-foreground',
                  )}
                />
                {conversation.isSpeaking ? t('demoAgent.speaking') : t('demoAgent.listening')}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 rounded-full"
                aria-pressed={micMuted}
                aria-label={micMuted ? t('demoAgent.unmute') : t('demoAgent.mute')}
                onClick={() => setMicMuted((muted) => !muted)}
              >
                {micMuted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
              </Button>
              <Button type="button" variant="destructive" size="sm" className="rounded-full" onClick={end}>
                <PhoneOff aria-hidden="true" />
                {t('demoAgent.end')}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                className="rounded-full"
                disabled={busy}
                onClick={() => void start('guided')}
              >
                <Sparkles aria-hidden="true" />
                {busy ? t('demoAgent.connecting') : t('demoAgent.startGuided')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={busy}
                onClick={() => void start('qa')}
              >
                <MessageCircleQuestionMark aria-hidden="true" />
                {t('demoAgent.startQa')}
              </Button>
            </>
          )}
        </div>
      </div>
    </>
  )
}

/** Voice demo agent for internal product demos (ElevenLabs WebRTC + driver.js highlights). */
export default function DemoAgentWidget() {
  const { pathname } = useLocation()
  if (isDemoAgentHiddenPath(pathname)) {
    return null
  }
  return (
    <ConversationProvider>
      <DemoAgentPanel />
    </ConversationProvider>
  )
}
