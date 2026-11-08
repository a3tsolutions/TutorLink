import { Link, type LinkProps } from 'react-router-dom'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Loader2 } from 'lucide-react'

type Variant = 'primary' | 'secondary' | 'ghost' | 'amber' | 'danger'
type Size = 'sm' | 'md' | 'lg'

const base = 'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-[background,box-shadow,transform,color,border-color] duration-150 active:scale-[.97] disabled:opacity-55 disabled:pointer-events-none text-center leading-tight'
const variants: Record<Variant, string> = {
  primary: 'bg-forest text-ivory hover:bg-forest-deep shadow-[0_1px_0_rgb(255_255_255/.12)_inset,0_6px_14px_-6px_rgb(16_44_36/.5)]',
  secondary: 'bg-white text-forest border border-line hover:border-forest/40 hover:bg-ivory',
  ghost: 'text-forest hover:bg-sage/60',
  amber: 'bg-amber text-forest-deep hover:bg-[#cf8d47]',
  danger: 'bg-white text-danger border border-danger/30 hover:bg-danger/5',
}
const sizes: Record<Size, string> = { sm: 'text-sm px-3 py-1.5', md: 'text-[15px] px-4 py-2.5', lg: 'text-base px-6 py-3.5' }

export const btn = (v: Variant = 'primary', s: Size = 'md', extra = '') => `${base} ${variants[v]} ${sizes[s]} ${extra}`

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: Variant; size?: Size; loading?: boolean; children: ReactNode }

export function Button({ variant = 'primary', size = 'md', loading, className = '', children, disabled, ...rest }: Props) {
  return (
    <button className={btn(variant, size, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

export function ButtonLink({ variant = 'primary', size = 'md', className = '', ...rest }: LinkProps & { variant?: Variant; size?: Size }) {
  return <Link className={btn(variant, size, className)} {...rest} />
}
