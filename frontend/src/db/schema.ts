/**
 * Row types that mirror the PostgreSQL v4 schema (tutorlink_db, described 2026-10-29).
 * Demo-store ids are numbers; they become strings only at the API boundary (see src/api).
 * Field names stay snake_case so FastAPI/Pydantic JSON maps straight onto them.
 * Timestamps are ISO strings; `time` columns are "HH:MM".
 */

// ---------- enums (CHECK constraints) ----------
/** v4: grades.education_level and subject_levels.education_level (CHECK constraints) */
export type EducationLevel = 'Schooling' | 'Junior College'
export type Role = 'parent' | 'tutor' | 'admin'
export type AccountStatus = 'active' | 'suspended'
export type ContactMethod = 'email' | 'phone'
export type ProfileStatus = 'draft' | 'pending_review' | 'published' | 'rejected' | 'changes_requested'
/** home = at the student's home, tutor_home = at the tutor's home, online = video lessons */
export type TeachingMode = 'home' | 'tutor_home' | 'online'
export type FeeUnit = 'hourly' | 'per_session' | 'monthly'
export type VerificationType = 'identity' | 'qualification'
export type VerificationStatus = 'pending' | 'approved' | 'rejected'
export type ModerationDecision = 'approved' | 'rejected' | 'changes_requested'
export type EnquiryStatus = 'Pending' | 'Accepted' | 'Declined' | 'Cancelled' | 'Closed'
export type ResponseType = 'Accepted' | 'Declined' | 'Message'
export type CancellationStatus = 'Pending' | 'Confirmed' | 'Rejected'
export type InteractionType = 'TRIAL_LESSON' | 'ONGOING_TUITION'
export type TrialStatus = 'Not Scheduled' | 'Scheduled' | 'Completed' | 'Cancelled' | 'Not Held'
export type OngoingStatus = 'Not Started' | 'Active' | 'Completed' | 'Stopped'
export type InteractionStatus = TrialStatus | OngoingStatus
export type DisputeStatus = 'None' | 'Disputed' | 'Resolved'
export type ReviewVisibility = 'visible' | 'hidden'
export type ReviewDecision = 'hide' | 'restore'

export const TRIAL_STATUSES: TrialStatus[] = ['Not Scheduled', 'Scheduled', 'Completed', 'Cancelled', 'Not Held']
export const ONGOING_STATUSES: OngoingStatus[] = ['Not Started', 'Active', 'Completed', 'Stopped']

// ---------- lookup tables ----------
/** Standard 1-10 are 'Schooling'; Standard 11-12 are 'Junior College'. */
export interface Grade { grade_id: number; grade_name: string; sort_order: number; education_level: EducationLevel }
export interface EducationBoard { board_id: number; board_name: string; is_active: boolean }
export interface Subject { subject_id: number; subject_name: string; is_active: boolean }
export interface Locality { locality_id: number; locality_name: string; city: string; is_active: boolean; is_listed?: boolean }
/** One Service Area (localities.city) for an in-person mode, with an optional Locality and landmark. */
export interface DemoArea { service_area: string; locality_id: number | null; specific_area: string | null }
/** Which levels a subject is taught at. Mathematics and English have both; the rest have one. PK (subject_id, education_level). */
export interface SubjectLevel { subject_id: number; education_level: EducationLevel }
export interface Language { language_id: number; language_name: string }

// ---------- people ----------
export interface User {
  user_id: number
  full_name: string
  email: string
  phone: string | null
  /** Never populated in the frontend demo. Hashing belongs to the backend only. */
  password_hash: string
  role: Role
  account_status: AccountStatus
  created_at: string
}
export interface ParentProfile { parent_profile_id: number; user_id: number; preferred_contact_method: ContactMethod | null }
export interface StudentProfile { student_id: number; parent_profile_id: number; student_name: string | null; board_id: number; grade_id: number }
export interface StudentRequiredSubject { student_id: number; subject_id: number }

export interface TutorProfile {
  tutor_id: number
  user_id: number
  bio: string | null
  qualifications_summary: string
  experience_years: number
  photo_url: string | null
  offers_home_tuition: boolean
  offers_online_tuition: boolean
  /** Lessons at the tutor's own home */
  offers_tutor_home_tuition: boolean
  /** Where the tutor's home is; required when offers_tutor_home_tuition */
  tutor_home_area: DemoArea | null
  profile_status: ProfileStatus
  time_zone: string
  submitted_for_review_at: string | null
}

// ---------- tutor junction tables ----------
/**
 * v4 tutor_offerings: ONE row = one tutor + one board + one individual grade + one subject.
 * PK (tutor_id, board_id, grade_id, subject_id). This is the single source of truth for what a
 * tutor teaches; never derive a match from separate board / grade / subject lists.
 * Invariant: the subject must exist in subject_levels for the grade's education_level.
 */
export interface TutorOffering { tutor_id: number; board_id: number; grade_id: number; subject_id: number }
export interface TutorServiceArea extends DemoArea { tutor_id: number }
export interface TutorTeachingLanguage { tutor_id: number; language_id: number }

export interface TutorAvailability {
  availability_id: number
  tutor_id: number
  /** 1 = Monday … 7 = Sunday */
  day_of_week: number
  start_time: string
  end_time: string
  is_active: boolean
}
export interface TutorFeeOption {
  fee_option_id: number
  tutor_id: number
  subject_id: number
  teaching_mode: TeachingMode
  amount_inr: number
  fee_unit: FeeUnit
  is_active: boolean
}

// ---------- trust & moderation ----------
export interface VerificationRecord {
  verification_id: number
  tutor_id: number
  verification_type: VerificationType
  status: VerificationStatus
  reviewed_by_admin_id: number | null
  reviewed_at: string | null
  document_reference: string | null
}
export interface ProfileModerationRecord {
  moderation_id: number
  tutor_id: number
  admin_user_id: number
  decision: ModerationDecision
  reason: string | null
  created_at: string
}

// ---------- enquiry lifecycle ----------
export interface Enquiry {
  enquiry_id: number
  parent_profile_id: number
  student_id: number
  tutor_id: number
  message: string
  status: EnquiryStatus
  created_at: string
  updated_at: string
}
export interface EnquirySubject { enquiry_id: number; subject_id: number }
export interface EnquiryResponse {
  response_id: number
  enquiry_id: number
  responder_user_id: number
  response_type: ResponseType
  response_text: string | null
  created_at: string
}
export interface EnquiryCancellationRequest {
  cancellation_request_id: number
  enquiry_id: number
  requested_by_user_id: number
  responded_by_user_id: number | null
  reason: string | null
  status: CancellationStatus
  requested_at: string
  responded_at: string | null
}
export interface TuitionInteraction {
  interaction_id: number
  enquiry_id: number
  interaction_type: InteractionType
  interaction_status: InteractionStatus
  reported_by_user_id: number
  reported_at: string
  confirmed_by_user_id: number | null
  confirmed_at: string | null
  dispute_status: DisputeStatus
  trial_scheduled_at: string | null
  trial_schedule_proposed_by_user_id: number | null
  trial_schedule_confirmed_by_user_id: number | null
  trial_schedule_confirmed_at: string | null
  trial_outcome: 'Completed' | 'Cancelled' | 'Not Held' | null
  trial_outcome_proposed: 'Completed' | 'Cancelled' | 'Not Held' | null
  trial_outcome_proposed_by_user_id: number | null
  trial_outcome_confirmer_user_id: number | null
  trial_outcome_confirmed_at: string | null
}
export interface Review {
  review_id: number
  interaction_id: number
  parent_profile_id: number
  tutor_id: number
  rating: number
  review_text: string | null
  moderation_status: ReviewVisibility
  created_at: string
}
export interface ReviewModerationRecord {
  review_moderation_id: number
  review_id: number
  admin_user_id: number
  decision: ReviewDecision
  reason: string | null
  created_at: string
}

/** The whole demo database. Each key is a table. */
export interface DB {
  grades: Grade[]
  education_boards: EducationBoard[]
  subjects: Subject[]
  subject_levels: SubjectLevel[]
  localities: Locality[]
  languages: Language[]
  users: User[]
  parent_profiles: ParentProfile[]
  student_profiles: StudentProfile[]
  student_required_subjects: StudentRequiredSubject[]
  tutor_profiles: TutorProfile[]
  tutor_offerings: TutorOffering[]
  tutor_service_areas: TutorServiceArea[]
  tutor_teaching_languages: TutorTeachingLanguage[]
  tutor_availability: TutorAvailability[]
  tutor_fee_options: TutorFeeOption[]
  verification_records: VerificationRecord[]
  profile_moderation_records: ProfileModerationRecord[]
  enquiries: Enquiry[]
  enquiry_subjects: EnquirySubject[]
  enquiry_responses: EnquiryResponse[]
  enquiry_cancellation_requests: EnquiryCancellationRequest[]
  tuition_interactions: TuitionInteraction[]
  reviews: Review[]
  review_moderation_records: ReviewModerationRecord[]
}
