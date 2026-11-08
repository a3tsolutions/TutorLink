import { useId } from 'react'
import { Check, Minus, X } from 'lucide-react'
import { apiIsLive } from '../../api'
import type { TutorModel } from '../../data/tutorModel'
import { useReferenceData } from '../../data/useReferenceData'
import { matchTutor, type Requirement } from '../../data/matchModel'

/** Explains a demo match score criterion by criterion. */
export function MatchPanel({ tutor, requirement, title }: { tutor: TutorModel; requirement: Requirement; title: string }) {
  const titleId = useId()
  const { lookups: L } = useReferenceData(); if (!L) return null
  const { score, criteria } = matchTutor(tutor, requirement, { subject: L.subjectName, board: L.boardName, locality: L.localityName })
  return (
    <section className="card p-5" aria-labelledby={titleId}>
      <div className="flex items-start justify-between gap-3">
        <h2 id={titleId} className="wrap-safe text-base font-bold">{title}</h2>
        {score != null && (
          <span className="relative grid size-14 shrink-0 place-items-center">
            <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden>
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--color-ivory-dim)" strokeWidth="3.5" />
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--color-forest)" strokeWidth="3.5" strokeLinecap="round"
                strokeDasharray={`${(score / 100) * 97.4} 97.4`} className="transition-[stroke-dasharray] duration-700" />
            </svg>
            <span className="text-xs font-extrabold text-forest-deep">{score}%</span>
          </span>
        )}
      </div>
      <p className="mt-1 text-xs">{apiIsLive ? 'Match score: a weighted checklist of what you chose. It is not AI and not a quality rating.' : 'Demo match score: a weighted checklist of what you chose. It is not AI and not a quality rating.'}</p>
      <ul className="mt-4 space-y-2.5">
        {criteria.map((c) => (
          <li key={c.label} className="flex min-w-0 items-start gap-2.5 text-sm">
            <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${c.met === null ? 'bg-ivory-dim text-body' : c.met ? 'bg-forest text-ivory' : 'bg-danger/10 text-danger'}`}>
              {c.met === null ? <Minus className="size-3" /> : c.met ? <Check className="size-3" /> : <X className="size-3" />}
            </span>
            <span className="wrap-safe flex-1"><strong className="text-forest-deep">{c.label}</strong> <span className="text-body/90">— {c.detail}</span></span>
            <span className="shrink-0 text-xs font-semibold text-body/70">{c.weight} pts</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
