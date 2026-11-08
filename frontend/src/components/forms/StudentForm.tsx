import { useState } from 'react'
import type { Id, StudentRow } from '../../api'
import { useApi } from '../../data/ApiProvider'
import { useAction } from '../../data/useAction'
import { useReferenceData } from '../../data/useReferenceData'
import { Button } from '../ui/Button'
import { ChipGroup, SelectField, TextField } from '../ui/Field'
import { LoadError, LoadingBlock } from '../ui/QueryState'

/**
 * Create or edit a student through api.parent.createStudent / updateStudent.
 * Subjects offered depend on the chosen class's education level (Schooling or Junior College); changing the class drops
 * subjects that level does not teach. The backend checks the same rule again.
 */
export function StudentForm({ student, onDone, compact }: { student?: StudentRow; onDone: (id: Id) => void; compact?: boolean }) {
  const api = useApi()
  const act = useAction()
  const ref = useReferenceData()
  const L = ref.lookups
  const [name, setName] = useState(student?.student_name ?? '')
  const [board, setBoard] = useState<Id | ''>(student?.board_id ?? '')
  const [grade, setGrade] = useState<Id | ''>(student?.grade_id ?? '')
  const [subjects, setSubjects] = useState<Id[]>(student?.required_subject_ids ?? [])
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!L) {
    return ref.status === 'error'
      ? <LoadError title="We couldn’t load the options" message={ref.error} onRetry={ref.refetch} />
      : <LoadingBlock rows={2} />
  }
  const level = L.grades.find((g) => g.grade_id === grade)?.education_level
  const levelSubjects = level ? L.subjectsForLevel(level) : []

  const submit = async () => {
    setTried(true)
    if (!board || !grade) return
    setBusy(true)
    const input = { student_name: name.trim() || null, board_id: board, grade_id: grade, required_subject_ids: subjects }
    const r = student
      ? await act(async () => { await api.parent.updateStudent(student.student_id, input); return student.student_id }, 'Student updated.')
      : await act(async () => (await api.parent.createStudent(input)).student_id, 'Student added.')
    setBusy(false)
    if (r.ok) onDone(r.value)
  }

  return (
    <div className="space-y-4">
      <TextField label="Student’s first name" hint="Optional. Tutors see it on your enquiry." value={name} onChange={(e) => setName(e.target.value)} />
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Board" required value={board} error={tried && !board ? 'Choose a board.' : undefined} onChange={(e) => setBoard(e.target.value)}>
          <option value="">Select</option>{L.boards.map((b) => <option key={b.board_id} value={b.board_id}>{b.board_name}</option>)}
        </SelectField>
        <SelectField label="Class or year" required value={grade} error={tried && !grade ? 'Choose a class.' : undefined}
          onChange={(e) => {
            const g = e.target.value
            const lv = L.grades.find((x) => x.grade_id === g)?.education_level
            const allowed = lv ? L.subjectsForLevel(lv).map((s) => s.subject_id) : []
            setGrade(g)
            setSubjects((cur) => cur.filter((id) => allowed.includes(id)))
          }}>
          <option value="">Select</option>{L.grades.map((g) => <option key={g.grade_id} value={g.grade_id}>{g.grade_name}</option>)}
        </SelectField>
      </div>
      {!compact && <ChipGroup legend="Subjects that need support" hint={level ? undefined : 'Choose a class first to see its subjects.'} options={levelSubjects.map((s) => ({ value: s.subject_id, label: s.subject_name }))} value={subjects} onChange={setSubjects} />}
      <Button type="button" loading={busy} onClick={() => void submit()}>{student ? 'Save student' : 'Add student'}</Button>
    </div>
  )
}
