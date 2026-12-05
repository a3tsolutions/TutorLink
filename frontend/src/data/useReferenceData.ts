/**
 * Reference data (boards, grades, subjects, languages, localities) from api.reference.get().
 * One request per API instance is shared by every component; a failed request is not cached, and
 * refetch() forces a new one. Ids are strings and are never assumed to be contiguous.
 *
 * Replaces useLookups() (src/db/store.tsx) for screens as they migrate. It adds no fields:
 * everything below is derived from ReferenceData in src/api/types.ts.
 */
import { useMemo, useRef } from 'react'
import type { Board, EducationLevel, Grade, Id, Language, Locality, ReferenceData, SubjectRef, TutorLinkApi } from '../api'
import { compareText } from './locationAreas'
import { useApiQuery, type QueryResult } from './useApiQuery'

const cache = new WeakMap<TutorLinkApi, Promise<ReferenceData>>()

function loadReference(api: TutorLinkApi, force: boolean): Promise<ReferenceData> {
  if (force) cache.delete(api)
  let p = cache.get(api)
  if (!p) {
    const created = api.reference.get()
    p = created
    cache.set(api, created)
    created.catch(() => { if (cache.get(api) === created) cache.delete(api) })
  }
  return p
}

const UNKNOWN = '—'

export interface ReferenceLookups {
  boards: Board[]
  /** Sorted by sort_order. */
  grades: Grade[]
  subjects: SubjectRef[]
  languages: Language[]
  /** Only the localities offered in dropdowns; localityName also resolves older, unlisted ones. */
  localities: Locality[]
  serviceAreas: string[]
  boardName: (id: Id) => string
  gradeName: (id: Id) => string
  subjectName: (id: Id) => string
  languageName: (id: Id) => string
  localityName: (id: Id) => string
  /** Grades of one education level, in sort order. */
  gradesForLevel: (level: EducationLevel) => Grade[]
  /** Subjects valid for one education level (from SubjectRef.levels). */
  subjectsForLevel: (level: EducationLevel) => SubjectRef[]
}

export function makeLookups(ref: ReferenceData): ReferenceLookups {
  const grades = [...ref.grades].sort((a, b) => a.sort_order - b.sort_order)
  const names = <T,>(rows: T[], id: (r: T) => Id, name: (r: T) => string) => {
    const m = new Map(rows.map((r) => [id(r), name(r)] as const))
    return (key: Id) => m.get(key) ?? UNKNOWN
  }
  return {
    boards: ref.boards, grades, subjects: ref.subjects, languages: ref.languages, localities: ref.localities.filter((l) => l.is_listed !== false).sort((a, b) => compareText(a.locality_name, b.locality_name)), serviceAreas: [...(ref.service_areas ?? [])].sort(compareText),
    boardName: names(ref.boards, (b) => b.board_id, (b) => b.board_name),
    gradeName: names(grades, (g) => g.grade_id, (g) => g.grade_name),
    subjectName: names(ref.subjects, (s) => s.subject_id, (s) => s.subject_name),
    languageName: names(ref.languages, (l) => l.language_id, (l) => l.language_name),
    localityName: names(ref.localities, (l) => l.locality_id, (l) => l.locality_name),
    gradesForLevel: (level) => grades.filter((g) => g.education_level === level),
    subjectsForLevel: (level) => ref.subjects.filter((s) => s.levels.includes(level)),
  }
}

export interface ReferenceQuery extends Omit<QueryResult<ReferenceData>, 'data'> {
  data: ReferenceData | undefined
  /** Present once status is 'ready'. */
  lookups: ReferenceLookups | undefined
}

export function useReferenceData(): ReferenceQuery {
  const force = useRef(false)
  const q = useApiQuery((api) => { const f = force.current; force.current = false; return loadReference(api, f) }, [])
  const lookups = useMemo(() => (q.data ? makeLookups(q.data) : undefined), [q.data])
  return { ...q, lookups, refetch: () => { force.current = true; q.refetch() } }
}
