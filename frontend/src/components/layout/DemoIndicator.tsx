import { useState } from 'react'
import { FlaskConical } from 'lucide-react'
import { Dialog } from '../ui/Dialog'
import { Button, ButtonLink } from '../ui/Button'
import { useStore } from '../../db/store'
import { SelectField } from '../ui/Field'
import { statusLabel } from '../ui/misc'

/** Explains demo mode and lets the viewer choose which sample parent/tutor they act as. */
export function DemoIndicator() {
  const [open, setOpen] = useState(false)
  const { db, session, setSession, resetDemo } = useStore()
  const parents = db.users.filter((u) => u.role === 'parent')
  const tutors = db.tutor_profiles.map((t) => ({ t, u: db.users.find((u) => u.user_id === t.user_id)! }))
  return (
    <>
      <button onClick={() => setOpen(true)} className="press inline-flex shrink-0 items-center gap-1 rounded-full border border-amber/50 bg-amber/10 px-2 py-0.5 text-[11px] font-bold text-amber-ink hover:bg-amber/20" aria-label="Demo mode: what is sample data, and who you are acting as">
        <FlaskConical className="size-3" aria-hidden /> Demo
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="You are viewing a demo">
        <div className="space-y-4 text-sm">
          <p>Everything runs in your browser against a demo copy of the TutorLink database. People, reviews, documents and enquiries are <strong>fictional sample data</strong>. Nothing is sent to a server.</p>
          <p>The same rules as the real database apply here: a tutor appears in search only when published, an accepted enquiry needs both sides to agree before it is cancelled, and only confirmed lessons can be reviewed.</p>
          <div className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-2">
            <SelectField label="Act as parent" value={session.parentUserId} onChange={(e) => setSession({ ...session, parentUserId: Number(e.target.value) })}>
              {parents.map((p) => <option key={p.user_id} value={p.user_id}>{p.full_name}</option>)}
            </SelectField>
            <SelectField label="Act as tutor" value={session.tutorUserId} onChange={(e) => setSession({ ...session, tutorUserId: Number(e.target.value) })}>
              {tutors.map(({ t, u }) => <option key={u.user_id} value={u.user_id}>{u.full_name} · {statusLabel(t.profile_status)}</option>)}
            </SelectField>
          </div>
          <div className="grid gap-2 sm:grid-cols-3" onClick={(e) => (e.target as HTMLElement).closest('a') && setOpen(false)}>
            <ButtonLink to="/dashboard/parent" variant="secondary" size="sm">Parent view</ButtonLink>
            <ButtonLink to="/dashboard/tutor" variant="secondary" size="sm">Tutor view</ButtonLink>
            <ButtonLink to="/admin" variant="secondary" size="sm">Admin view</ButtonLink>
          </div>
          <Button variant="ghost" size="sm" onClick={() => { resetDemo(); setOpen(false) }}>Reset demo data</Button>
        </div>
      </Dialog>
    </>
  )
}
