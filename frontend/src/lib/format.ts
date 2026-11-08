import type { FeeUnit } from '../db/schema'
import { FEE_UNIT_LABEL } from '../db/queries'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
export const formatINR = (n: number) => inr.format(n)
export const feeText = (f: { amount_inr: number; fee_unit: FeeUnit }) => `${formatINR(f.amount_inr)} / ${FEE_UNIT_LABEL[f.fee_unit]}`
export const initials = (name: string) => name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
export const years = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} ${n === 1 ? 'year' : 'years'}`

/** "17:30" -> "5:30 pm" */
export function timeLabel(t: string) {
  const [h, m] = t.split(':').map(Number)
  const suffix = h >= 12 ? 'pm' : 'am'
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${suffix}`
}

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 30) return plural(Math.floor(s / 86400), 'day') + ' ago'
  return formatDate(iso)
}
