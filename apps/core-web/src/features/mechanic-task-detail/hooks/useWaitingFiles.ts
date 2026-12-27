import { useRef, useState } from 'react'
import { useOnBackOnline } from '@/hooks/useOnlineStatus'

/** Weak Wi-Fi drops requests while the browser stays "online", so the retry is also timed. */
export const UPLOAD_RETRY_MS = 5_000

/** Files that could not be sent for lack of a connection; they go out one by one once it is back (AUT-3198). */
export function useWaitingFiles(send: (file: File) => Promise<'sent' | 'offline' | 'failed'>, sending: boolean) {
  const [count, setCount] = useState(0)
  const filesRef = useRef<File[]>([])
  const sendingRef = useRef(false)

  /** Sends a picked file at once and keeps it for later if there is no connection. */
  const sendOrHold = async (file: File) => {
    if ((await send(file)) !== 'offline') return
    filesRef.current.push(file)
    setCount(filesRef.current.length)
  }

  const flush = async () => {
    if (sendingRef.current) return
    sendingRef.current = true
    while (filesRef.current.length > 0) {
      if ((await send(filesRef.current[0])) === 'offline') break
      filesRef.current.shift()
      setCount(filesRef.current.length)
    }
    sendingRef.current = false
  }

  useOnBackOnline(() => void flush(), count > 0 ? UPLOAD_RETRY_MS : undefined)

  /** `unfinished`: a file is not on the server yet, because it is being sent or waits for the connection. */
  return { count, unfinished: sending || count > 0, sendOrHold }
}
