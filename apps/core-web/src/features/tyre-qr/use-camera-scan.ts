import { useEffect, useRef, useState } from 'react'

import { loadQrDetector } from './load-qr-detector'

export type CameraScanStatus = 'starting' | 'scanning' | 'denied' | 'unavailable'

const SCAN_INTERVAL_MS = 250

function supportsTorch(track: MediaStreamTrack | undefined): boolean {
  const capabilities = track?.getCapabilities?.() as { torch?: boolean } | undefined
  return Boolean(capabilities?.torch)
}

function stopTracks(stream: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) track.stop()
}

/** Rear camera stream, or the failure status the sheet should show. */
async function openRearCamera(): Promise<MediaStream | 'denied' | 'unavailable'> {
  if (!navigator.mediaDevices?.getUserMedia) return 'unavailable'
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    })
  } catch (error) {
    const name = (error as { name?: string }).name
    return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable'
  }
}

type ScanLoop = {
  video: HTMLVideoElement
  isCancelled: () => boolean
  onDecoded: (text: string) => void
  setTimer: (timer: ReturnType<typeof setTimeout>) => void
}

async function runScanLoop({ video, isCancelled, onDecoded, setTimer }: ScanLoop) {
  const detector = await loadQrDetector()
  const tick = async () => {
    if (isCancelled()) return
    const codes = await detector.detect(video).catch(() => [])
    const text = codes[0]?.rawValue
    if (text && !isCancelled()) onDecoded(text)
    setTimer(setTimeout(() => void tick(), SCAN_INTERVAL_MS))
  }
  void tick()
}

/**
 * Rear camera stream plus QR detection loop. Every track is stopped when the component using it
 * unmounts (sheet closed) or scanning ends.
 */
export function useCameraScan(onDecoded: (text: string) => void) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const trackRef = useRef<MediaStreamTrack | undefined>(undefined)
  const decodedRef = useRef(onDecoded)
  const [status, setStatus] = useState<CameraScanStatus>('starting')
  const [torchAvailable, setTorchAvailable] = useState(false)
  const [torchOn, setTorchOn] = useState(false)

  useEffect(() => {
    decodedRef.current = onDecoded
  }, [onDecoded])

  useEffect(() => {
    let cancelled = false
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | undefined

    async function start() {
      const opened = await openRearCamera()
      if (typeof opened === 'string') {
        setStatus(opened)
        return
      }
      stream = opened
      const video = videoRef.current
      if (cancelled || !video) {
        stopTracks(stream)
        return
      }
      const [track] = stream.getVideoTracks()
      trackRef.current = track
      setTorchAvailable(supportsTorch(track))
      video.srcObject = stream
      await video.play().catch(() => undefined)
      try {
        await runScanLoop({
          video,
          isCancelled: () => cancelled,
          onDecoded: (text) => decodedRef.current(text),
          setTimer: (next) => {
            timer = next
          },
        })
        if (!cancelled) setStatus('scanning')
      } catch {
        stopTracks(stream)
        if (!cancelled) setStatus('unavailable')
      }
    }

    void start()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      stopTracks(stream)
    }
  }, [])

  const toggleTorch = () => {
    const next = !torchOn
    const constraints = { advanced: [{ torch: next }] } as unknown as MediaTrackConstraints
    void trackRef.current
      ?.applyConstraints(constraints)
      .then(() => setTorchOn(next))
      .catch(() => setTorchAvailable(false))
  }

  return { videoRef, status, torchAvailable, torchOn, toggleTorch }
}
