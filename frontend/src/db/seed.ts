/**
 * DEMONSTRATION SEED DATA — every person here is fictional.
 * Builds rows for every table so dashboards, moderation and reviews have something to show.
 * The same structure can be used to write a PostgreSQL seed script.
 *
 * v4 data model: what a tutor teaches is a set of tutor_offerings rows (tutor + board + class + subject).
 * Reference data (boards, grades, subjects, levels, languages, localities) comes from referenceData.ts, a snapshot of
 * get_reference_data(). Service areas and home localities use real reference localities.
 */
import type { DB, TutorOffering, FeeUnit, TeachingMode, VerificationStatus, ProfileStatus, AccountStatus } from './schema'
import { REF_BOARDS, REF_GRADES, REF_LANGUAGES, REF_SUBJECTS, REF_SUBJECT_LEVELS } from './referenceData'
import { DEMO_LOCALITIES } from './demoLocalities'

const DAY = 86_400_000
const ago = (days: number, hours = 10) => new Date(Date.now() - days * DAY + hours * 3_600_000 - 10 * 3_600_000).toISOString()

/** Exact reference-data names (see referenceData.ts). Using constants makes a typo a compile error. */
const B = { CBSE: 'CBSE', ICSE: 'ICSE/CISCE', MSB: 'Maharashtra State Board (SSC/HSC)', NIOS: 'NIOS' } as const

const byName = <T,>(rows: T[], pick: (r: T) => string, name: string, label: string): T => {
  const row = rows.find((r) => pick(r) === name)
  if (!row) throw new Error(`Seed: unknown ${label} "${name}"`)
  return row
}
const subj = (n: string) => byName(REF_SUBJECTS, (r) => r.subject_name, n, 'subject').subject_id
const board = (n: string) => byName(REF_BOARDS, (r) => r.board_name, n, 'board').board_id
const loc = (n: string) => byName(DEMO_LOCALITIES, (r) => r.locality_name, n, 'locality')
/** Same carry-over as migration 010: keep the Locality only when it is the area's only one and is listed. */
const areasOf = (names: string[]) => {
  const rows = names.map(loc)
  return [...new Set(rows.map((r) => r.city))].map((city) => {
    const mine = rows.filter((r) => r.city === city)
    return { service_area: city, locality_id: mine.length === 1 && mine[0].is_listed ? mine[0].locality_id : null, specific_area: null }
  })
}
const lang = (n: string) => byName(REF_LANGUAGES, (r) => r.language_name, n, 'language').language_id
/** Standard 1-12 by number. Grade ids are not contiguous, so always resolve through the name. */
const gradeRow = (std: number) => byName(REF_GRADES, (r) => r.grade_name, `Standard ${std}`, 'grade')
const grade = (std: number) => gradeRow(std).grade_id

/**
 * One offering block mirrors the database call add_tutor_offerings(tutor, board, from_grade, to_grade, subjects[]):
 * the class range must stay inside ONE education level and every subject must exist at that level.
 * expandOffering() enforces both, so a seed row that the real database would reject throws immediately.
 */
interface OfferingBlock { boards: string[]; grades: [from: number, to: number]; subjects: string[] }

function expandOffering(tutor_id: number, blocks: OfferingBlock[]): TutorOffering[] {
  const rows: TutorOffering[] = []
  for (const blk of blocks) {
    const [from, to] = blk.grades
    const levels = new Set<string>()
    for (let std = from; std <= to; std++) levels.add(gradeRow(std).education_level)
    if (levels.size !== 1) throw new Error(`Seed: tutor ${tutor_id} class range ${from}-${to} crosses education levels`)
    for (const b of blk.boards) for (let std = from; std <= to; std++) for (const s of blk.subjects) {
      const g = gradeRow(std)
      if (!REF_SUBJECT_LEVELS.some((sl) => sl.subject_id === subj(s) && sl.education_level === g.education_level))
        throw new Error(`Seed: subject "${s}" is not taught at the ${g.education_level} level (tutor ${tutor_id}, ${g.grade_name})`)
      rows.push({ tutor_id, board_id: board(b), grade_id: g.grade_id, subject_id: subj(s) })
    }
  }
  return rows
}

interface TutorSeed {
  name: string; email: string; bio: string | null; quals: string; exp: number
  home: boolean; online: boolean; status: ProfileStatus; account?: AccountStatus
  /** Locality of the tutor's own home if they also teach there (a real reference locality) */
  tutorHome?: string
  offerings: OfferingBlock[]; areas: string[]; languages: string[]
  fees: [subject: string, mode: TeachingMode, amount: number, unit: FeeUnit][]
  slots: [day: number, start: string, end: string][]
  verification?: [identity: VerificationStatus | null, qualification: VerificationStatus | null]
  moderation?: { decision: 'approved' | 'rejected' | 'changes_requested'; reason: string | null }
}

const TUTORS: TutorSeed[] = [
  { name: 'Ananya Kulkarni', email: 'ananya.k@demo.tutorlink', exp: 9, home: true, online: true, status: 'published',
    bio: 'I help students who find Mathematics stressful build steady, exam-ready confidence. Most of my students are preparing for Class 10 boards. Each session is a short concept recap, worked examples, then timed practice, and parents get a weekly progress note.',
    quals: 'M.Sc. Mathematics, B.Ed.', offerings: [{ boards: [B.CBSE, B.ICSE], grades: [8, 10], subjects: ['Mathematics', 'Science'] }],
    areas: ['Andheri', 'Goregaon', 'Juhu'], languages: ['English', 'Marathi', 'Hindi'],
    fees: [['Mathematics', 'home', 7500, 'monthly'], ['Science', 'home', 7000, 'monthly'], ['Mathematics', 'online', 600, 'per_session']],
    slots: [[1, '17:00', '20:30'], [2, '17:00', '20:30'], [3, '17:00', '20:30'], [4, '17:00', '20:30'], [5, '17:00', '20:30'], [6, '10:00', '13:00']] },
  { name: 'Rohan Mehta', email: 'rohan.m@demo.tutorlink', exp: 12, home: true, online: false, status: 'published',
    bio: 'I teach senior-secondary Physics and Chemistry with an emphasis on derivations and numerical problem solving. We start from the NCERT text, then move to board-pattern numericals and previous papers.',
    quals: 'B.Tech. Mechanical Engineering, M.Sc. Physics', offerings: [{ boards: [B.CBSE, B.MSB], grades: [11, 12], subjects: ['Physics', 'Chemistry'] }],
    areas: ['Versova', 'Vile Parle', 'Juhu'], languages: ['English', 'Hindi', 'Gujarati'],
    fees: [['Physics', 'home', 1200, 'hourly'], ['Chemistry', 'home', 1200, 'hourly']],
    slots: [[2, '18:00', '21:00'], [4, '18:00', '21:00'], [6, '09:00', '14:00'], [7, '09:00', '14:00']] },
  { name: 'Sneha Patil', email: 'sneha.p@demo.tutorlink', exp: 6, home: true, online: false, status: 'published',
    bio: 'Patient primary-school tutor who keeps homework time calm and builds reading habits early. Homework support plus fifteen minutes of reading every session, with hands-on examples for Mathematics.',
    quals: 'B.A. English, D.El.Ed.', offerings: [{ boards: [B.MSB, B.CBSE], grades: [1, 5], subjects: ['Mathematics', 'English', 'Marathi', 'Science'] }],
    areas: ['Jogeshwari', 'Juhu'], languages: ['Marathi', 'English', 'Hindi'],
    fees: [['Mathematics', 'home', 3500, 'monthly'], ['Mathematics', 'tutor_home', 2500, 'monthly'], ['English', 'home', 3500, 'monthly'], ['Marathi', 'home', 3000, 'monthly']],
    tutorHome: 'Jogeshwari',
    slots: [[1, '15:30', '19:00'], [2, '15:30', '19:00'], [3, '15:30', '19:00'], [4, '15:30', '19:00'], [5, '15:30', '19:00']] },
  { name: 'Farhan Shaikh', email: 'farhan.s@demo.tutorlink', exp: 8, home: true, online: true, status: 'published',
    bio: 'I help students write with clarity and read literature closely, from grammar foundations to ICSE text analysis. Every session includes a short writing task with written feedback.',
    quals: 'M.A. English Literature', offerings: [{ boards: [B.ICSE, B.CBSE, B.MSB], grades: [4, 10], subjects: ['English', 'Social Studies'] }],
    areas: ['Andheri', 'Versova'], languages: ['English', 'Hindi'],
    fees: [['English', 'home', 900, 'hourly'], ['English', 'online', 700, 'hourly'], ['Social Studies', 'home', 800, 'hourly']],
    slots: [[1, '14:00', '18:00'], [3, '14:00', '18:00'], [5, '14:00', '18:00'], [7, '10:00', '13:00']] },
  { name: 'Priya Iyer', email: 'priya.i@demo.tutorlink', exp: 15, home: true, online: true, status: 'published',
    bio: 'Former school teacher who now tutors full time. I focus on diagrams, terminology and long-answer writing, using chapter mind-maps, labelled diagram practice and fortnightly mock tests.',
    quals: 'M.Sc. Biochemistry, B.Ed.', offerings: [{ boards: [B.CBSE, B.ICSE], grades: [9, 10], subjects: ['Science'] },
      { boards: [B.CBSE, B.ICSE], grades: [11, 12], subjects: ['Biology', 'Chemistry'] }],
    areas: ['Vile Parle', 'Versova', 'Andheri'], languages: ['English', 'Hindi'],
    fees: [['Biology', 'home', 14000, 'monthly'], ['Chemistry', 'home', 14000, 'monthly'], ['Science', 'home', 12000, 'monthly'], ['Biology', 'online', 1000, 'per_session']],
    slots: [[1, '07:00', '09:30'], [2, '07:00', '09:30'], [3, '07:00', '09:30'], [6, '11:00', '16:00'], [7, '11:00', '16:00']] },
  { name: 'Vikram Desai', email: 'vikram.d@demo.tutorlink', exp: 10, home: true, online: true, status: 'published',
    bio: 'I work with NIOS learners who need flexible daytime schedules, including students returning to studies. We plan around the NIOS exam calendar and assignment submissions.',
    quals: 'M.Com., CA Intermediate', offerings: [{ boards: [B.NIOS, B.MSB], grades: [9, 10], subjects: ['Mathematics'] },
      { boards: [B.NIOS, B.MSB], grades: [11, 12], subjects: ['Mathematics', 'Economics', 'Accountancy'] }], tutorHome: 'Goregaon',
    areas: ['Goregaon', 'Andheri'], languages: ['English', 'Hindi', 'Marathi'],
    fees: [['Accountancy', 'home', 6000, 'monthly'], ['Accountancy', 'tutor_home', 4500, 'monthly'], ['Economics', 'online', 5000, 'monthly'], ['Mathematics', 'home', 6000, 'monthly']],
    slots: [[1, '10:00', '16:00'], [2, '10:00', '16:00'], [3, '10:00', '16:00'], [4, '10:00', '16:00'], [5, '10:00', '16:00'], [6, '10:00', '16:00']] },
  { name: 'Meera Joshi', email: 'meera.j@demo.tutorlink', exp: 4, home: true, online: true, status: 'published',
    bio: 'Second-language tutor for students who need help with Hindi and Marathi grammar and writing: grammar drills, letter and essay writing, and reading aloud.',
    quals: 'M.A. Hindi, B.A. Marathi', offerings: [{ boards: [B.MSB, B.CBSE, B.ICSE], grades: [5, 10], subjects: ['Hindi', 'Marathi'] }],
    areas: ['Jogeshwari', 'Juhu', 'Vile Parle'], languages: ['Marathi', 'Hindi', 'English'],
    fees: [['Hindi', 'home', 450, 'per_session'], ['Marathi', 'home', 450, 'per_session'], ['Hindi', 'online', 350, 'per_session']],
    slots: [[1, '18:00', '20:00'], [2, '18:00', '20:00'], [3, '18:00', '20:00'], [4, '18:00', '20:00'], [5, '18:00', '20:00']] },
  { name: 'Arjun Nair', email: 'arjun.n@demo.tutorlink', exp: 3, home: false, online: true, status: 'published',
    bio: 'Software engineer who tutors online on weekends. I cover the board syllabus and practical file work in Python: we code along together, then you finish a small exercise before the next session.',
    quals: 'B.E. Computer Engineering', offerings: [{ boards: [B.CBSE, B.ICSE], grades: [9, 10], subjects: ['Computer Science', 'Mathematics'] },
      { boards: [B.CBSE, B.ICSE], grades: [11, 12], subjects: ['Mathematics'] }],
    areas: [], languages: ['English', 'Hindi'],
    fees: [['Computer Science', 'online', 700, 'hourly'], ['Mathematics', 'online', 650, 'hourly']],
    slots: [[3, '19:00', '21:00'], [6, '10:00', '18:00'], [7, '10:00', '18:00']] },
  { name: 'Kavita Rao', email: 'kavita.r@demo.tutorlink', exp: 7, home: true, online: false, status: 'published',
    bio: 'I bridge the gap between primary and secondary school, when Mathematics and Science become more abstract. Concept first using everyday objects, then textbook exercises.',
    quals: 'B.Sc. Chemistry, B.Ed.', offerings: [{ boards: [B.MSB, B.CBSE], grades: [6, 8], subjects: ['Mathematics', 'Science'] }],
    areas: ['Goregaon', 'Jogeshwari', 'Andheri'], languages: ['English', 'Hindi', 'Marathi'],
    fees: [['Mathematics', 'home', 4500, 'monthly'], ['Science', 'home', 4500, 'monthly']],
    slots: [[1, '16:00', '19:30'], [2, '16:00', '19:30'], [3, '16:00', '19:30'], [4, '16:00', '19:30'], [5, '16:00', '19:30']] },
  { name: 'Sameer Khan', email: 'sameer.k@demo.tutorlink', exp: 11, home: true, online: true, status: 'published', account: 'suspended',
    bio: 'Commerce tutor focused on accounting formats, presentation and HSC board patterns.',
    quals: 'M.Com., MBA Finance', offerings: [{ boards: [B.MSB, B.CBSE], grades: [11, 12], subjects: ['Accountancy', 'Economics'] }],
    areas: ['Andheri', 'Goregaon'], languages: ['English', 'Hindi'],
    fees: [['Accountancy', 'home', 10000, 'monthly'], ['Economics', 'online', 8000, 'monthly']],
    slots: [[1, '19:00', '21:30'], [3, '19:00', '21:30'], [7, '09:00', '12:00']] },
  { name: 'Nisha Fernandes', email: 'nisha.f@demo.tutorlink', exp: 2, home: true, online: false, status: 'published',
    bio: 'Early-years tutor who uses phonics games and picture books to build reading fluency, with a simple reading log for parents.',
    quals: 'B.A. Psychology, Certificate in Early Childhood Education', offerings: [{ boards: [B.ICSE, B.CBSE], grades: [1, 4], subjects: ['English'] }],
    areas: ['Versova', 'Vile Parle'], languages: ['English', 'Hindi'],
    fees: [['English', 'home', 400, 'hourly']],
    slots: [[1, '14:30', '17:30'], [2, '14:30', '17:30'], [3, '14:30', '17:30'], [4, '14:30', '17:30']] },
  { name: 'Aditya Bhosale', email: 'aditya.b@demo.tutorlink', exp: 5, home: true, online: true, status: 'published',
    bio: 'SSC-focused tutor who knows the state board paper pattern well and teaches in English or Marathi. Algebra and Geometry are taught separately, with weekly timed tests.',
    quals: 'B.Sc. Physics', offerings: [{ boards: [B.MSB], grades: [9, 10], subjects: ['Mathematics', 'Science'] }],
    areas: ['Jogeshwari', 'Juhu', 'Goregaon'], languages: ['Marathi', 'English', 'Hindi'],
    fees: [['Mathematics', 'home', 5500, 'monthly'], ['Science', 'home', 5000, 'monthly'], ['Mathematics', 'online', 450, 'per_session']],
    slots: [[1, '07:00', '09:00'], [2, '07:00', '09:00'], [3, '19:00', '21:00'], [4, '19:00', '21:00'], [6, '07:00', '09:00']] },
  { name: 'Harish Pillai', email: 'harish.p@demo.tutorlink', exp: 18, home: true, online: true, status: 'published',
    bio: 'Retired senior-college lecturer offering rigorous Class 11–12 Mathematics: proof-first understanding followed by mixed-difficulty problem sets.',
    quals: 'M.Sc. Mathematics, M.Phil. Mathematics', offerings: [{ boards: [B.CBSE, B.ICSE, B.MSB], grades: [11, 12], subjects: ['Mathematics', 'Physics'] }], tutorHome: 'Juhu',
    areas: ['Juhu', 'Andheri', 'Versova'], languages: ['English', 'Hindi'],
    fees: [['Mathematics', 'home', 1500, 'hourly'], ['Mathematics', 'tutor_home', 1200, 'hourly'], ['Mathematics', 'online', 1200, 'hourly'], ['Physics', 'home', 1500, 'hourly']],
    slots: [[1, '06:30', '09:00'], [2, '06:30', '09:00'], [3, '06:30', '09:00'], [6, '08:00', '13:00'], [7, '08:00', '13:00']] },
  { name: 'Tanvi Shah', email: 'tanvi.s@demo.tutorlink', exp: 1, home: true, online: true, status: 'pending_review',
    bio: 'History student offering weekend help with maps, timelines and structured answer writing.',
    quals: 'B.A. History (final year)', offerings: [{ boards: [B.CBSE], grades: [6, 10], subjects: ['Social Studies', 'English'] }],
    areas: ['Vile Parle'], languages: ['English', 'Gujarati', 'Hindi'],
    fees: [['Social Studies', 'home', 3000, 'monthly'], ['Social Studies', 'online', 2500, 'monthly']],
    slots: [[6, '14:00', '18:00'], [7, '14:00', '18:00']], verification: ['pending', 'pending'] },
  { name: 'Karan Malhotra', email: 'karan.m@demo.tutorlink', exp: 2, home: true, online: false, status: 'changes_requested',
    bio: null, quals: 'B.Sc. Mathematics', offerings: [{ boards: [B.CBSE], grades: [6, 9], subjects: ['Mathematics'] }],
    areas: ['Goregaon'], languages: [],
    fees: [['Mathematics', 'home', 4000, 'monthly']],
    slots: [[2, '17:00', '19:00'], [4, '17:00', '19:00']], verification: ['approved', 'rejected'],
    moderation: { decision: 'changes_requested', reason: 'Please add a teaching bio and at least one teaching language. The qualification document was unreadable; upload a clearer copy.' } },
]

export const ADMIN_USER_ID = 1

/**
 * Demo-only seed integrity checks. Mirrors the database rules the demo can break by editing this file:
 * active fees need an offering for their subject, fee modes need the matching teaching mode, tutor_home needs a locality,
 * and every enquiry subject must be taught by the tutor ON THE SAME OFFERING ROW as the student's board and grade.
 */
function assertSeedIntegrity(db: DB): void {
  const fail = (m: string): never => { throw new Error(`Seed integrity: ${m}`) }
  const has = (t: number, b: number | null, g: number | null, s: number) =>
    db.tutor_offerings.some((o) => o.tutor_id === t && (b === null || o.board_id === b) && (g === null || o.grade_id === g) && o.subject_id === s)
  for (const tp of db.tutor_profiles) {
    if (tp.offers_tutor_home_tuition && !tp.tutor_home_area) fail(`tutor ${tp.tutor_id} offers tutor_home without a Service Area`)
    for (const f of db.tutor_fee_options.filter((x) => x.tutor_id === tp.tutor_id && x.is_active)) {
      if (!has(tp.tutor_id, null, null, f.subject_id)) fail(`tutor ${tp.tutor_id} has an active fee for a subject with no offering`)
      const ok = f.teaching_mode === 'home' ? tp.offers_home_tuition : f.teaching_mode === 'online' ? tp.offers_online_tuition : tp.offers_tutor_home_tuition
      if (!ok) fail(`tutor ${tp.tutor_id} has a ${f.teaching_mode} fee but does not offer that mode`)
    }
  }
  for (const e of db.enquiries) {
    const st = db.student_profiles.find((s) => s.student_id === e.student_id)
    if (!st) { fail(`enquiry ${e.enquiry_id} has no student`); continue }
    for (const es of db.enquiry_subjects.filter((x) => x.enquiry_id === e.enquiry_id))
      if (!has(e.tutor_id, st.board_id, st.grade_id, es.subject_id)) fail(`enquiry ${e.enquiry_id}: tutor ${e.tutor_id} has no single offering row for the student's board, grade and subject ${es.subject_id}`)
  }
}

export function buildSeed(): DB {
  const db: DB = {
    grades: REF_GRADES.map((r) => ({ ...r })), education_boards: REF_BOARDS.map((r) => ({ ...r })), subjects: REF_SUBJECTS.map((r) => ({ ...r })),
    subject_levels: REF_SUBJECT_LEVELS.map((r) => ({ ...r })), localities: DEMO_LOCALITIES.map((r) => ({ ...r })), languages: REF_LANGUAGES.map((r) => ({ ...r })),
    users: [
      { user_id: 1, full_name: 'Asha Rao', email: 'admin@demo.tutorlink', phone: null, password_hash: '', role: 'admin', account_status: 'active', created_at: ago(200) },
      { user_id: 2, full_name: 'Neha Verma', email: 'neha.v@demo.tutorlink', phone: '9800000002', password_hash: '', role: 'parent', account_status: 'active', created_at: ago(60) },
      { user_id: 3, full_name: 'Rahul Desai', email: 'rahul.d@demo.tutorlink', phone: '9800000003', password_hash: '', role: 'parent', account_status: 'active', created_at: ago(90) },
      { user_id: 4, full_name: 'Imran Qureshi', email: 'imran.q@demo.tutorlink', phone: null, password_hash: '', role: 'parent', account_status: 'active', created_at: ago(120) },
    ],
    parent_profiles: [
      { parent_profile_id: 1, user_id: 2, preferred_contact_method: 'phone' },
      { parent_profile_id: 2, user_id: 3, preferred_contact_method: 'email' },
      { parent_profile_id: 3, user_id: 4, preferred_contact_method: null },
    ],
    student_profiles: [
      { student_id: 1, parent_profile_id: 1, student_name: 'Aarav', board_id: board(B.CBSE), grade_id: grade(9) },
      { student_id: 2, parent_profile_id: 1, student_name: 'Diya', board_id: board(B.ICSE), grade_id: grade(4) },
      { student_id: 3, parent_profile_id: 2, student_name: 'Ishaan', board_id: board(B.MSB), grade_id: grade(10) },
      { student_id: 4, parent_profile_id: 2, student_name: 'Myra', board_id: board(B.MSB), grade_id: grade(7) },
      { student_id: 5, parent_profile_id: 3, student_name: 'Zara', board_id: board(B.CBSE), grade_id: grade(12) },
    ],
    student_required_subjects: [
      [1, 'Mathematics'], [1, 'Science'], [2, 'English'], [3, 'Mathematics'], [3, 'Science'], [4, 'Science'],
      [5, 'Physics'], [5, 'Chemistry'], [5, 'Mathematics'],
    ].map(([s, n]) => ({ student_id: s as number, subject_id: subj(n as string) })),
    tutor_profiles: [], tutor_offerings: [], tutor_service_areas: [], tutor_teaching_languages: [],
    tutor_availability: [], tutor_fee_options: [], verification_records: [], profile_moderation_records: [],
    enquiries: [], enquiry_subjects: [], enquiry_responses: [], enquiry_cancellation_requests: [],
    tuition_interactions: [], reviews: [], review_moderation_records: [],
  }

  let fee = 1, slot = 1, ver = 1, mod = 1
  TUTORS.forEach((t, i) => {
    const tutor_id = i + 1
    const user_id = 101 + i
    db.users.push({ user_id, full_name: t.name, email: t.email, phone: null, password_hash: '', role: 'tutor', account_status: t.account ?? 'active', created_at: ago(150 - i * 5) })
    const submitted = t.status === 'pending_review' ? ago(2) : ago(100 - i)
    db.tutor_profiles.push({
      tutor_id, user_id, bio: t.bio, qualifications_summary: t.quals, experience_years: t.exp, photo_url: null,
      offers_home_tuition: t.home, offers_online_tuition: t.online,
      offers_tutor_home_tuition: !!t.tutorHome, tutor_home_area: t.tutorHome ? areasOf([t.tutorHome])[0] : null, profile_status: t.status, time_zone: 'Asia/Kolkata', submitted_for_review_at: submitted,
    })
    db.tutor_offerings.push(...expandOffering(tutor_id, t.offerings))
    areasOf(t.areas).forEach((a) => db.tutor_service_areas.push({ tutor_id, ...a }))
    t.languages.forEach((l) => db.tutor_teaching_languages.push({ tutor_id, language_id: lang(l) }))
    t.fees.forEach(([s, mode, amount, unit]) => db.tutor_fee_options.push({ fee_option_id: fee++, tutor_id, subject_id: subj(s), teaching_mode: mode, amount_inr: amount, fee_unit: unit, is_active: true }))
    t.slots.forEach(([d, s, e]) => db.tutor_availability.push({ availability_id: slot++, tutor_id, day_of_week: d, start_time: s, end_time: e, is_active: true }))

    const [idStatus, qualStatus] = t.verification ?? ['approved', 'approved']
    ;([['identity', idStatus], ['qualification', qualStatus]] as const).forEach(([type, status]) => {
      if (!status) return
      const decided = status !== 'pending'
      db.verification_records.push({
        verification_id: ver++, tutor_id, verification_type: type, status,
        reviewed_by_admin_id: decided ? ADMIN_USER_ID : null, reviewed_at: decided ? ago(99 - i) : null,
        document_reference: `docs/tutor-${tutor_id}/${type}.pdf`,
      })
    })
    const m = t.moderation ?? (t.status === 'published' ? { decision: 'approved' as const, reason: null } : null)
    if (m) db.profile_moderation_records.push({ moderation_id: mod++, tutor_id, admin_user_id: ADMIN_USER_ID, decision: m.decision, reason: m.reason, created_at: ago(98 - i) })
  })

  const tutor = (name: string) => TUTORS.findIndex((t) => t.name === name) + 1
  const tutorUser = (name: string) => 100 + tutor(name)
  const parentUser = (pp: number) => db.parent_profiles.find((p) => p.parent_profile_id === pp)!.user_id
  let enq = 1, resp = 1, inter = 1, rev = 1

  /** Adds an enquiry plus its subjects and optional history, keeping ids consistent. */
  function enquiry(pp: number, student: number, tutorName: string, subjects: string[], message: string, status: 'Pending' | 'Accepted' | 'Declined' | 'Closed', daysAgo: number) {
    const enquiry_id = enq++
    db.enquiries.push({ enquiry_id, parent_profile_id: pp, student_id: student, tutor_id: tutor(tutorName), message, status, created_at: ago(daysAgo), updated_at: ago(status === 'Pending' ? daysAgo : Math.max(daysAgo - 1, 0)) })
    subjects.forEach((s) => db.enquiry_subjects.push({ enquiry_id, subject_id: subj(s) }))
    if (status !== 'Pending') {
      const type = status === 'Declined' ? 'Declined' : 'Accepted'
      db.enquiry_responses.push({ enquiry_id, response_id: resp++, responder_user_id: tutorUser(tutorName), response_type: type,
        response_text: type === 'Accepted' ? 'Happy to help. Shall we start with a trial lesson this week?' : 'Sorry, my weekday slots are full this term.', created_at: ago(daysAgo - 1) })
    }
    return enquiry_id
  }
  function message(enquiry_id: number, user_id: number, text: string, daysAgo: number) {
    db.enquiry_responses.push({ response_id: resp++, enquiry_id, responder_user_id: user_id, response_type: 'Message', response_text: text, created_at: ago(daysAgo, 14) })
  }
  function interaction(enquiry_id: number, type: 'TRIAL_LESSON' | 'ONGOING_TUITION', status: string, reporter: number, confirmer: number | null, daysAgo: number, dispute: 'None' | 'Disputed' | 'Resolved' = 'None') {
    const interaction_id = inter++
    db.tuition_interactions.push({ interaction_id, enquiry_id, interaction_type: type, interaction_status: status as never, reported_by_user_id: reporter, reported_at: ago(daysAgo),
      confirmed_by_user_id: confirmer, confirmed_at: confirmer ? ago(daysAgo - 1) : null, dispute_status: dispute,
      trial_scheduled_at: type === 'TRIAL_LESSON' ? ago(daysAgo - 1) : null,
      trial_schedule_proposed_by_user_id: type === 'TRIAL_LESSON' ? reporter : null,
      trial_schedule_confirmed_by_user_id: type === 'TRIAL_LESSON' ? confirmer : null,
      trial_schedule_confirmed_at: type === 'TRIAL_LESSON' && confirmer ? ago(daysAgo - 1) : null,
      trial_outcome: type === 'TRIAL_LESSON' && confirmer && ['Completed', 'Cancelled', 'Not Held'].includes(status) ? status as 'Completed' | 'Cancelled' | 'Not Held' : null,
      trial_outcome_proposed: type === 'TRIAL_LESSON' && confirmer && ['Completed', 'Cancelled', 'Not Held'].includes(status) ? status as 'Completed' | 'Cancelled' | 'Not Held' : null,
      trial_outcome_proposed_by_user_id: type === 'TRIAL_LESSON' && confirmer && ['Completed', 'Cancelled', 'Not Held'].includes(status) ? reporter : null,
      trial_outcome_confirmer_user_id: type === 'TRIAL_LESSON' && confirmer && ['Completed', 'Cancelled', 'Not Held'].includes(status) ? confirmer : null,
      trial_outcome_confirmed_at: type === 'TRIAL_LESSON' && confirmer && ['Completed', 'Cancelled', 'Not Held'].includes(status) ? ago(daysAgo - 1) : null })
    return interaction_id
  }
  function review(interaction_id: number, pp: number, tutorName: string, rating: number, text: string, daysAgo: number) {
    const review_id = rev++
    db.reviews.push({ review_id, interaction_id, parent_profile_id: pp, tutor_id: tutor(tutorName), rating, review_text: text, moderation_status: 'visible', created_at: ago(daysAgo) })
    return review_id
  }

  // Neha (pp 1) — accepted with trial + ongoing tuition and a review
  const e1 = enquiry(1, 1, 'Ananya Kulkarni', ['Mathematics'], 'Aarav finds Algebra difficult and has his term exam in six weeks. Could you take two evening sessions a week?', 'Accepted', 34)
  message(e1, parentUser(1), 'Thursday at 6 pm works for the trial. See you then.', 32)
  const i1 = interaction(e1, 'TRIAL_LESSON', 'Completed', tutorUser('Ananya Kulkarni'), parentUser(1), 30)
  interaction(e1, 'ONGOING_TUITION', 'Active', tutorUser('Ananya Kulkarni'), parentUser(1), 27)
  review(i1, 1, 'Ananya Kulkarni', 5, 'Structured trial lesson. Aarav understood factorisation for the first time and actually enjoyed the practice.', 28)

  enquiry(1, 1, 'Priya Iyer', ['Science'], 'Looking for help with Biology diagrams and long answers for Class 9.', 'Pending', 2)
  const e3 = enquiry(1, 2, 'Farhan Shaikh', ['English'], 'Diya needs help with grammar and composition. Weekend mornings preferred.', 'Accepted', 6)
  interaction(e3, 'TRIAL_LESSON', 'Scheduled', tutorUser('Farhan Shaikh'), null, 4)
  enquiry(1, 2, 'Nisha Fernandes', ['English'], 'Reading support for Class 4, twice a week.', 'Declined', 20)

  // Rahul (pp 2)
  enquiry(2, 3, 'Farhan Shaikh', ['English'], 'Ishaan needs help with letter and essay writing before the SSC prelims.', 'Pending', 1)
  const e6 = enquiry(2, 3, 'Aditya Bhosale', ['Mathematics'], 'SSC board Mathematics revision, Algebra and Geometry papers.', 'Closed', 80)
  const i6 = interaction(e6, 'TRIAL_LESSON', 'Completed', tutorUser('Aditya Bhosale'), parentUser(2), 76)
  interaction(e6, 'ONGOING_TUITION', 'Completed', tutorUser('Aditya Bhosale'), parentUser(2), 40)
  review(i6, 2, 'Aditya Bhosale', 4, 'Clear about the paper pattern and the weekly tests helped. Occasionally rescheduled at short notice.', 38)
  const e7 = enquiry(2, 4, 'Kavita Rao', ['Science'], 'Myra needs Science support for Class 7.', 'Accepted', 25)
  interaction(e7, 'TRIAL_LESSON', 'Completed', tutorUser('Kavita Rao'), parentUser(2), 21, 'Disputed')

  // Imran (pp 3)
  const e8 = enquiry(3, 5, 'Rohan Mehta', ['Physics'], 'Zara needs Physics numericals practice for Class 12 boards.', 'Accepted', 18)
  db.enquiry_cancellation_requests.push({ cancellation_request_id: 1, enquiry_id: e8, requested_by_user_id: parentUser(3), responded_by_user_id: null,
    reason: 'We have moved to a coaching class that covers Physics.', status: 'Pending', requested_at: ago(1), responded_at: null })
  const e9 = enquiry(3, 5, 'Priya Iyer', ['Chemistry'], 'Organic Chemistry revision for Class 12.', 'Closed', 120)
  const i9 = interaction(e9, 'ONGOING_TUITION', 'Completed', tutorUser('Priya Iyer'), parentUser(3), 110)
  review(i9, 3, 'Priya Iyer', 5, 'Very organised. The mind-maps helped a lot before tests.', 70)
  const e10 = enquiry(3, 5, 'Harish Pillai', ['Mathematics'], 'Calculus and probability for Class 12.', 'Closed', 150)
  const i10 = interaction(e10, 'TRIAL_LESSON', 'Completed', tutorUser('Harish Pillai'), parentUser(3), 145)
  const r10 = review(i10, 3, 'Harish Pillai', 2, 'Contained the tutor’s personal phone number and a private dispute about fees.', 140)
  db.reviews.find((r) => r.review_id === r10)!.moderation_status = 'hidden'
  db.review_moderation_records.push({ review_moderation_id: 1, review_id: r10, admin_user_id: ADMIN_USER_ID, decision: 'hide', reason: 'Contains personal contact details.', created_at: ago(139) })

  assertSeedIntegrity(db)
  return db
}
