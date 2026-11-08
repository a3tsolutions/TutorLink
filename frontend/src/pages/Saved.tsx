import { Heart } from 'lucide-react'
import { TutorCard, TutorCardSkeleton } from '../components/tutor/TutorCard'
import { ButtonLink } from '../components/ui/Button'
import { LoadError } from '../components/ui/QueryState'
import { EmptyState } from '../components/ui/misc'
import { useSavedTutors } from '../data/useTutorSearch'
import { useClientState } from '../state/ClientState'

/**
 * Saved tutors for everyone (FG-025). The shortlist is kept in this browser (ClientState), needs only public profiles and
 * no account, so this page is public: an anonymous visitor, a parent, a tutor and an admin all see their own device's list.
 * The parent dashboard keeps its own Saved tab.
 */
export default function Saved() {
  const { saved } = useClientState()
  const q = useSavedTutors()
  const gone = q.status === 'ready' && q.tutors ? saved.length - q.tutors.length : 0
  return (
    <div className="container-page py-10">
      <h1 className="display text-4xl sm:text-5xl">Saved tutors</h1>
      <p className="mt-2 max-w-xl text-sm">Your shortlist is kept in this browser, so you don’t need an account to use it. Clearing your browser data removes it.</p>
      <div className="mt-8">
        {saved.length === 0 ? (
          <EmptyState icon={<Heart className="size-6" />} title="No saved tutors yet" action={<ButtonLink to="/tutors">Find tutors</ButtonLink>}>
            Tap the heart on a tutor to keep them here.
          </EmptyState>
        ) : q.status === 'error' ? (
          <LoadError title="We couldn’t load your saved tutors" message={q.error} onRetry={q.refetch} />
        ) : !q.tutors ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">{saved.slice(0, 3).map((id) => <TutorCardSkeleton key={id} />)}</div>
        ) : (
          <>
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {q.tutors.map((t) => <div key={t.tutor_id} className="grid"><TutorCard tutor={t} /></div>)}
            </div>
            {gone > 0 && <p className="mt-6 text-sm">{gone} saved {gone === 1 ? 'tutor is' : 'tutors are'} no longer available, so {gone === 1 ? 'it is' : 'they are'} not shown.</p>}
          </>
        )}
      </div>
    </div>
  )
}
