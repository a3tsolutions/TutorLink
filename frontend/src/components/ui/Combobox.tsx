import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'

export interface ComboOption { value: string; label: string }

/**
 * Searchable dropdown (ARIA combobox with a listbox). Type to filter, or open the list and pick.
 * Keyboard: Arrow Up/Down move, Enter selects, Escape closes. The list scrolls inside a fixed height,
 * so long option lists never lengthen the page.
 */
export function Combobox({ label, options, value, onChange, placeholder = 'Search or choose', hint, required, emptyText = 'No matches' }: {
  label: string
  options: ComboOption[]
  value: string | null
  onChange: (value: string) => void
  placeholder?: string
  hint?: string
  required?: boolean
  emptyText?: string
}) {
  const id = useId()
  const listId = `${id}-list`
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const selected = options.find((o) => o.value === value) ?? null

  // Names that start with the typed text come first, then names that contain it.
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    const starts = options.filter((o) => o.label.toLowerCase().startsWith(q))
    const contains = options.filter((o) => !o.label.toLowerCase().startsWith(q) && o.label.toLowerCase().includes(q))
    return [...starts, ...contains]
  }, [options, query])

  const openList = () => {
    if (open) return
    setQuery('')
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }
  const choose = (o: ComboOption) => { onChange(o.value); setOpen(false); setQuery('') }

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) { setOpen(false); setQuery('') } }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  useEffect(() => {
    if (open) document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, id])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) openList(); else setActive((i) => Math.min(i + 1, shown.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (open) setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      if (open) { e.preventDefault(); if (shown[active]) choose(shown[active]) }
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); setOpen(false); setQuery('') }
    } else if (e.key === 'Tab') {
      setOpen(false); setQuery('')
    }
  }

  return (
    <div className="min-w-0" ref={rootRef}>
      <label htmlFor={id} className="label">
        {label} {required && <span className="text-danger" aria-hidden>*</span>}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-body/70" aria-hidden />
        <input
          id={id} type="text" role="combobox" autoComplete="off" className="input pl-9 pr-9"
          aria-required={required || undefined} aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? `${id}-opt-${active}` : undefined}
          placeholder={selected ? selected.label : placeholder}
          value={open ? query : (selected?.label ?? '')}
          onFocus={openList} onClick={openList} onKeyDown={onKeyDown}
          onChange={(e) => { if (!open) setOpen(true); setQuery(e.target.value); setActive(0) }}
        />
        <ChevronDown className={`pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-forest transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
        {open && (
          <ul id={listId} role="listbox" aria-label={label}
            className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-line bg-white p-1 shadow-[var(--shadow-lift)]">
            {shown.length === 0 && <li role="presentation" className="px-3 py-2 text-sm">{emptyText}</li>}
            {shown.map((o, i) => (
              <li key={o.value} id={`${id}-opt-${i}`} role="option" aria-selected={o.value === value}
                // mousedown would blur the input and close the list before the click lands
                onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)} onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-forest-deep ${i === active ? 'bg-sage/60' : ''} ${o.value === value ? 'bg-sage' : ''}`}>
                <span className="wrap-safe">{o.label}</span>
                {o.value === value && <Check className="size-4 shrink-0 text-forest" aria-hidden />}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="sr-only" aria-live="polite">{open ? `${shown.length} ${shown.length === 1 ? 'result' : 'results'}` : ''}</p>
      {hint && <p className="mt-1 text-xs text-body/80">{hint}</p>}
    </div>
  )
}
