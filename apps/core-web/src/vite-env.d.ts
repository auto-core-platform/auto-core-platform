/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Demo agent: origin phones use for the booking QR code (LAN address of the presenter laptop). */
  readonly VITE_DEMO_PUBLIC_ORIGIN?: string
  /** Web push (AUT-766). Both are public; an empty VAPID key means push is off. */
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string
  readonly VITE_FIREBASE_VAPID_PUBLIC_KEY?: string
}

declare module '*.svg?raw' {
  const content: string
  export default content
}
