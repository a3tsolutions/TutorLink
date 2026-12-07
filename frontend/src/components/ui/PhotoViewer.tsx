import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Avatar, safePhotoSrc } from './misc'

/**
 * A profile picture that opens full screen when pressed, like a WhatsApp DP: dark backdrop, the name on top, the photo large in the middle.
 * Esc, the close button or a press outside the photo closes it. Without a usable photo it renders the plain initials avatar, not a button.
 */
export function PhotoViewer({ name, src, size = 104 }: { name: string; src?: string | null; size?: number }) {
  const photo = safePhotoSrc(src)
  const [open, setOpen] = useState(false)
  if (!photo) return <Avatar name={name} size={size} src={src} />
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`View ${name}’s profile photo`} aria-haspopup="dialog"
        className="press group relative shrink-0 cursor-zoom-in rounded-full focus-visible:outline-3 focus-visible:outline-amber">
        <Avatar name={name} size={size} src={photo} />
        <span aria-hidden className="absolute inset-0 rounded-full bg-black/0 transition-colors group-hover:bg-black/10" />
      </button>
      {open && <Viewer name={name} src={photo} onClose={() => setOpen(false)} />}
    </>
  )
}

function Viewer({ name, src, onClose }: { name: string; src: string; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
      // The close button is the only control, so Tab stays on it.
      if (e.key === 'Tab') { e.preventDefault(); closeRef.current?.focus() }
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      prev?.focus()
    }
  }, [])

  // Portal to <body> so a parent with a transform or backdrop-filter cannot trap the fixed overlay.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${name}’s profile photo`} className="fade-in fixed inset-0 z-[70] flex flex-col bg-black/90">
      <div className="flex items-center gap-3 px-4 py-3 text-white">
        <Avatar name={name} size={40} src={failed ? null : src} />
        <p className="wrap-safe min-w-0 flex-1 truncate text-base font-semibold">{name}</p>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close photo" className="rounded-full p-2 hover:bg-white/15 focus-visible:outline-3 focus-visible:outline-amber">
          <X className="size-6" aria-hidden />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-4 sm:p-8" onClick={onClose}>
        {failed ? (
          <Avatar name={name} size={240} src={null} />
        ) : (
          <img src={src} alt={`${name}’s profile photo`} referrerPolicy="no-referrer" decoding="async" onError={() => setFailed(true)}
            onClick={(e) => e.stopPropagation()}
            className="rise max-h-full max-w-full rounded-2xl object-contain shadow-2xl" />
        )}
      </div>
    </div>,
    document.body,
  )
}
