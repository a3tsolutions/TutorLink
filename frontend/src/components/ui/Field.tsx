import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

interface Wrap { label: string; error?: string; hint?: string; required?: boolean }

function FieldShell({ id, label, error, hint, required, children }: Wrap & { id: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="label">
        {label} {required && <span className="text-danger" aria-hidden>*</span>}
      </label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="mt-1 text-xs text-body/80">{hint}</p>}
      {error && <p id={`${id}-err`} role="alert" className="mt-1 text-xs font-semibold text-danger">{error}</p>}
    </div>
  )
}

const describe = (id: string, error?: string, hint?: string) => (error ? `${id}-err` : hint ? `${id}-hint` : undefined)

export function TextField({ label, error, hint, required, ...rest }: Wrap & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <FieldShell {...{ id, label, error, hint, required }}>
      <input id={id} className="input" aria-required={required || undefined} aria-invalid={!!error} aria-describedby={describe(id, error, hint)} {...rest} />
    </FieldShell>
  )
}

export function SelectField({ label, error, hint, required, children, ...rest }: Wrap & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId()
  return (
    <FieldShell {...{ id, label, error, hint, required }}>
      <select id={id} className="input appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2212%22 height=%228%22><path d=%22M1 1l5 5 5-5%22 stroke=%22%23173F32%22 stroke-width=%221.6%22 fill=%22none%22/></svg>')] bg-[length:12px] bg-[position:right_14px_center] bg-no-repeat pr-9" aria-required={required || undefined} aria-invalid={!!error} aria-describedby={describe(id, error, hint)} {...rest}>
        {children}
      </select>
    </FieldShell>
  )
}

export function TextArea({ label, error, hint, required, ...rest }: Wrap & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId()
  return (
    <FieldShell {...{ id, label, error, hint, required }}>
      <textarea id={id} className="input min-h-28 resize-y" aria-required={required || undefined} aria-invalid={!!error} aria-describedby={describe(id, error, hint)} {...rest} />
    </FieldShell>
  )
}

export interface Opt<V> { value: V; label: string }

/** Multi-select as toggle chips, keyboard accessible via native checkboxes. */
export function ChipGroup<V extends string | number>({ legend, options, value, onChange, error, required, hint }: {
  legend: string; options: Opt<V>[]; value: V[]; onChange: (v: V[]) => void; error?: string; required?: boolean; hint?: string
}) {
  const id = useId()
  return (
    <fieldset aria-describedby={error ? `${id}-err` : undefined} className="min-w-0">
      <legend className="label">{legend} {required && <span className="text-danger" aria-hidden>*</span>}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = value.includes(o.value)
          return (
            <label key={String(o.value)} className={`press cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-amber ${on ? 'border-forest bg-forest text-ivory' : 'border-line bg-white text-forest hover:border-forest/40 hover:bg-sage/30'}`}>
              <input type="checkbox" className="sr-only" checked={on} onChange={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])} />
              {on && <span aria-hidden className="mr-1">✓</span>}{o.label}
            </label>
          )
        })}
      </div>
      {hint && !error && <p className="mt-1 text-xs text-body/80">{hint}</p>}
      {error && <p id={`${id}-err`} role="alert" className="mt-1 text-xs font-semibold text-danger">{error}</p>}
    </fieldset>
  )
}
