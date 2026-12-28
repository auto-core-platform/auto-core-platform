import * as React from 'react'

/** A first connect and a routine reconnect take about a second; only a longer gap counts as offline. */
export const REALTIME_OFFLINE_AFTER_MS = 5_000

/**
 * Whether the dashboard realtime socket is connected right now; false while it is not there at all. The gap is timed
 * here, not per component, so a page opened during an outage says so at once.
 */
let connected = false
let offline = false
let graceTimer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function notify() {
  listeners.forEach((listener) => listener())
}

function startGrace() {
  graceTimer ??= setTimeout(() => {
    offline = true
    notify()
  }, REALTIME_OFFLINE_AFTER_MS)
}

function setConnected(next: boolean) {
  if (next === connected) return
  connected = next
  offline = false
  clearTimeout(graceTimer)
  graceTimer = undefined
  if (!next) startGrace()
  notify()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!connected) startGrace()
  return () => {
    listeners.delete(listener)
  }
}

type ConnectionSocket = {
  on: (event: string, listener: () => void) => unknown
  off: (event: string, listener: () => void) => unknown
}

/** Follows one socket until the returned function is called. */
export function trackRealtimeConnection(socket: ConnectionSocket): () => void {
  const onConnect = () => setConnected(true)
  const onDisconnect = () => setConnected(false)
  socket.on('connect', onConnect)
  socket.on('disconnect', onDisconnect)
  return () => {
    socket.off('connect', onConnect)
    socket.off('disconnect', onDisconnect)
    setConnected(false)
  }
}

export function useRealtimeConnected(): boolean {
  return React.useSyncExternalStore(subscribe, () => connected)
}

/** True once the connection has been away for longer than a reconnect takes. */
export function useRealtimeOffline(): boolean {
  return React.useSyncExternalStore(subscribe, () => offline)
}
