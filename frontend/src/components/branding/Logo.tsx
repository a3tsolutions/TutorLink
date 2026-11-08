import { BRAND } from '../../lib/brand'

interface MarkProps { size?: number; tone?: 'light' | 'dark'; className?: string; title?: string }

/** Symbol: a roof sheltering an open book. Light tone = for light backgrounds. */
export function LogoMark({ size = 36, tone = 'light', className, title = BRAND.name }: MarkProps) {
  const book = tone === 'light' ? '#173F32' : '#F5F3E9'
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title} className={className}>
      <title>{title}</title>
      <path d="M10 26 L32 9 L54 26" fill="none" stroke="#D99B58" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="28.4" y="19.5" width="7.2" height="7.2" rx="1.4" fill={book} />
      <path d="M8 32c8-1.8 17-.2 22 4.6V57c-5.5-4.2-13.5-5.6-22-4.6Z" fill={book} />
      <path d="M56 32c-8-1.8-17-.2-22 4.6V57c5.5-4.2 13.5-5.6 22-4.6Z" fill={book} />
    </svg>
  )
}

export function Logo({ tone = 'light', showTagline = false, compact = false }: { tone?: 'light' | 'dark'; showTagline?: boolean; compact?: boolean }) {
  const text = tone === 'light' ? 'text-forest-deep' : 'text-ivory'
  const sub = tone === 'light' ? 'text-body' : 'text-sage'
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark size={compact ? 30 : 38} tone={tone} title="" />
      <span className="flex flex-col leading-none">
        <span className={`text-[1.35rem] font-extrabold tracking-tight ${text}`}>{BRAND.name}</span>
        {showTagline && <span className={`mt-1 text-xs font-semibold ${sub}`}>{BRAND.tagline}</span>}
      </span>
    </span>
  )
}
