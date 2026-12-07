/**
 * Data contract types for the v4 `tutorlink_db` description (generated 2026-10-29).
 *
 * Conventions
 * - Field names stay snake_case, exactly as the database functions return them.
 * - All bigint ids are `Id` (string). Postgres `numeric` is `Decimal` (number | string).
 * - Timestamps are ISO strings. `time` values are "HH:MM:SS" (use hhmm() from ids.ts for display).
 * - Row types are what the screen functions RETURN. Form state lives in the forms, not here.
 *
 * Column names of the table-returning functions, and the key names of the jsonb-returning
 * functions (reference data, public profile, dashboard, edit form, enquiry thread), were checked
 * against the complete v4 schema export (sections 1-12). A few rules are still UNCONFIRMED where
 * the schema gives none at all (see disputeInteraction in services.ts).
 */
import type { Decimal, Id } from './ids'
import type { LocationArea } from '../data/locationAreas'

// ---------- enums (CHECK constraints) ----------
export type Role = 'parent' | 'tutor' | 'admin'
/** Roles a visitor may choose when signing up. `admin` can never be self-assigned. */
export type SignupRole = Exclude<Role, 'admin'>
export type AccountStatus = 'active' | 'suspended'
export type ContactMethod = 'email' | 'phone'
export type EducationLevel = 'Schooling' | 'Junior College'
export type ProfileStatus = 'draft' | 'pending_review' | 'published' | 'rejected' | 'changes_requested'
export type TeachingMode = 'home' | 'online' | 'tutor_home'
export type Gender = 'Male' | 'Female' | 'Other'
export const GENDERS: readonly Gender[] = ['Male', 'Female', 'Other']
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

export const TRIAL_STATUSES: readonly TrialStatus[] = ['Not Scheduled', 'Scheduled', 'Completed', 'Cancelled', 'Not Held']
export const ONGOING_STATUSES: readonly OngoingStatus[] = ['Not Started', 'Active', 'Completed', 'Stopped']
export const REVIEW_MAX_CHARS = 500
export const RATING_MIN = 1
export const RATING_MAX = 5
/** search_tutors: tutor_home distance must be 0..10 km; the database default is 3. */
export const MAX_DISTANCE_KM_LIMIT = 10
export const DEFAULT_DISTANCE_KM = 3
/** list_* functions clamp p_limit to 1..100 (default 20). */
export const PAGE_SIZE_MAX = 100
export const PAGE_SIZE_DEFAULT = 20

// ---------- reference data: get_reference_data() ----------
export interface Board { board_id: Id; board_name: string }
export interface Grade { grade_id: Id; grade_name: string; education_level: EducationLevel; sort_order: number }
export interface SubjectRef { subject_id: Id; subject_name: string; levels: EducationLevel[] }
export interface Language { language_id: Id; language_name: string }
export interface Locality { locality_id: Id; locality_name: string; city: string; is_listed?: boolean }
export interface ReferenceData { boards: Board[]; grades: Grade[]; subjects: SubjectRef[]; languages: Language[]; localities: Locality[]; service_areas?: string[] }
/** list_subjects_for_level(education_level) */
export interface LevelSubject { subject_id: Id; subject_name: string }

// ---------- discovery: search_tutors() and get_public_tutor_profile() ----------
export interface SearchParams {
  mode: TeachingMode
  /** Optional for every mode (ignored for `online`). A Region alone lists every tutor of that Region; a Locality narrows it. */
  service_area?: string | null
  locality_id?: Id | null
  subject_id?: Id | null
  board_id?: Id | null
  grade_id?: Id | null
  language_id?: Id | null
  /** Only meaningful for `tutor_home`. 0..10, database default 3. */
  max_distance_km?: number | null
  /** search_tutors returns every match; paging is applied by the backend. */
  limit?: number
  offset?: number
}

/**
 * PROPOSED backend contract change (NOT implemented by any backend yet; the database description does not return these
 * from search_tutors). The tutor card and the client-side filters need them without one profile request per result.
 * Every field is optional so a backend that has not implemented them still type-checks: the UI treats an absent field as
 * "not provided" and never fills it in from anywhere else. Reuses the shapes get_public_tutor_profile already returns.
 */
export interface TutorSearchSummary {
  /** Public. The backend sends it for every published tutor; absent only for tutors who have not chosen one yet. */
  gender?: Gender | null
  /** Where the tutor teaches: Service Area, optional Locality, optional Specific Area / Landmark (public by product decision). */
  tutor_home_area?: PublicLocation | null
  student_home_areas?: PublicLocation[]
  /** Board + class run + subject NAMES, same shape as the profile's offerings. */
  offerings?: OfferingRow[]
  /** Active public fee options (all modes). */
  fee_options?: PublicFeeOption[]
  /** Localities served for home tuition. */
  service_areas?: PublicServiceArea[]
  /** Distinct weekdays (1 = Monday .. 7 = Sunday) with at least one active slot. */
  available_days?: number[]
  /** Active weekly slots (database migration 014). The time-of-day filter needs them; absent means "not provided", never "no slots". */
  availability?: PublicSlot[]
  /**
   * Verification status per document. The verified badge is shown only when BOTH are 'approved'.
   * The backend sends 'approved' for both on every public (published) tutor, because the database cannot publish a tutor
   * otherwise. When absent the badge stays hidden.
   */
  identity_status?: VerificationStatus | null
  qualification_status?: VerificationStatus | null
}

export interface TutorSearchRow extends TutorSearchSummary {
  tutor_id: Id
  full_name: string
  bio: string | null
  qualifications_summary: string
  experience_years: Decimal
  photo_url: string | null
  offers_home_tuition: boolean
  offers_online_tuition: boolean
  time_zone: string
  review_count: number
  avg_rating: Decimal | null
  offers_tutor_home_tuition: boolean
  /** Only present while the tutor offers tutor_home. */
  home_locality_id: Id | null
  home_locality_name: string | null
  /** Set only for tutor_home searches (0 when in the same locality). */
  distance_km: Decimal | null
}

export interface OfferingRow { board_id: Id; board_name: string; from_class: string; to_class: string; subjects: string[] }
/** public_tutor_fee_options (the PDF lists only the first columns; others are not exposed to the UI). */
export interface PublicFeeOption { fee_option_id: Id; tutor_id: Id; subject_id: Id; subject_name: string; teaching_mode: TeachingMode; amount_inr: Decimal; fee_unit: FeeUnit }
export interface PublicServiceArea { locality_id: Id | null; locality_name: string; city: string }
export interface PublicLocation { service_area: string; locality_id: Id | null; locality_name: string | null; specific_area: string | null }
export interface PublicSlot { day_of_week: number; start_time: string; end_time: string }
export interface PublicReview { review_id: Id; rating: number; review_text: string | null; created_at: string }

/** get_public_tutor_profile(tutor_id): the search row plus the page sections. Published tutors only (TL404 otherwise). */
export interface PublicTutorProfile extends Omit<TutorSearchRow, 'distance_km'> {
  /** Language NAMES, not ids. */
  languages: string[]
  offerings: OfferingRow[]
  fee_options: PublicFeeOption[]
  /** Empty unless the tutor offers home tuition. */
  service_areas: PublicServiceArea[]
  availability: PublicSlot[]
  /** Latest 10 visible reviews on confirmed, undisputed lessons. */
  recent_reviews: PublicReview[]
}

// ---------- accounts and session (backend-owned) ----------
export interface SessionUser {
  /** For display and for choosing which UI to show. Never send it back as proof of identity. */
  user_id: Id
  full_name: string
  role: Role
  account_status: AccountStatus
  parent_profile_id?: Id | null
  tutor_id?: Id | null
  /**
   * PROPOSED (not in the database contract): the parent's saved contact preference, so the dashboard can show it.
   * When absent the UI cannot know the stored value and says so; it never assumes "no preference".
   */
  preferred_contact_method?: ContactMethod | null
}
export interface SignUpInput { full_name: string; email: string; phone?: string; password: string; role: SignupRole }
export interface LoginInput { email: string; password: string }
export interface MessageResponse { message: string }

// ---------- parent: list_parent_students() ----------
export interface StudentRow {
  student_id: Id
  student_name: string | null
  board_id: Id
  board_name: string
  grade_id: Id
  grade_name: string
  education_level: EducationLevel
  required_subject_ids: Id[]
  required_subjects: string[]
}
export interface StudentInput { student_name?: string | null; board_id: Id; grade_id: Id; required_subject_ids: Id[] }
/** GET /me/reviews: reviews the signed-in parent wrote (hidden ones included, as in get_enquiry_thread). */
export interface MyReviewRow { review_id: Id; tutor_id: Id; tutor_name: string; rating: number; review_text: string | null; moderation_status: ReviewVisibility; created_at: string }

// ---------- enquiries: list_my_enquiries() and get_enquiry_thread() ----------
export interface InboxRow {
  enquiry_id: Id
  my_role: 'parent' | 'tutor'
  status: EnquiryStatus
  message: string
  created_at: string
  updated_at: string
  student_id: Id
  student_name: string | null
  board_name: string
  grade_name: string
  tutor_id: Id
  tutor_name: string
  parent_name: string
  other_party_name: string
  subjects: string[]
  last_response_type: ResponseType | null
  last_response_text: string | null
  last_response_at: string | null
  pending_cancellation: boolean
  /**
   * PROPOSED (not in the database contract): short reasons this enquiry waits on the caller, one or more of
   * 'Reply to enquiry' | 'Cancellation request' | 'Confirm lesson' | 'Leave a review'. When absent the UI shows only what
   * the row itself proves (tutor + Pending, or a pending cancellation) and never guesses about lessons or reviews.
   */
  needs_my_action?: string[]
}

export interface ThreadEnquiry {
  enquiry_id: Id
  status: EnquiryStatus
  message: string
  created_at: string
  updated_at: string
  student_id: Id
  student_name: string | null
  board_name: string
  grade_name: string
  tutor_id: Id
  tutor_name: string
  parent_name: string
  my_role: 'parent' | 'tutor'
}
export interface ThreadResponse { response_id: Id; responder_user_id: Id; responder_name: string; response_type: ResponseType; response_text: string | null; created_at: string }
export interface ThreadCancellation { cancellation_request_id: Id; requested_by_user_id: Id; status: CancellationStatus; reason: string | null; requested_at: string; responded_by_user_id: Id | null; responded_at: string | null }
export interface ThreadInteraction {
  interaction_id: Id; interaction_type: InteractionType; interaction_status: InteractionStatus; reported_by_user_id: Id; reported_at: string
  confirmed_by_user_id: Id | null; confirmed_at: string | null; dispute_status: DisputeStatus
  trial_scheduled_at: string | null; trial_schedule_proposed_by_user_id: Id | null; trial_schedule_confirmed_by_user_id: Id | null; trial_schedule_confirmed_at: string | null
  trial_outcome: 'Completed' | 'Cancelled' | 'Not Held' | null; trial_outcome_proposed: 'Completed' | 'Cancelled' | 'Not Held' | null
  trial_outcome_proposed_by_user_id: Id | null; trial_outcome_confirmer_user_id: Id | null; trial_outcome_confirmed_at: string | null
}
/** Hidden reviews are returned only to the parent who wrote them. */
export interface ThreadReview { review_id: Id; interaction_id: Id; rating: number; review_text: string | null; moderation_status: ReviewVisibility; created_at: string }
export interface EnquiryThread {
  enquiry: ThreadEnquiry
  subjects: { subject_id: Id; subject_name: string }[]
  responses: ThreadResponse[]
  cancellation_requests: ThreadCancellation[]
  interactions: ThreadInteraction[]
  reviews: ThreadReview[]
}
export interface InboxQuery { status?: EnquiryStatus | null; limit?: number; offset?: number }
export interface CreateEnquiryInput { tutor_id: Id; student_id: Id; subject_ids: Id[]; message: string }

// ---------- tutor: dashboard, edit form, offerings, fees, availability ----------
export interface TutorDashboard {
  tutor_id: Id
  profile_status: ProfileStatus
  submitted_for_review_at: string | null
  /** Human-readable items still needed to publish, e.g. "identity verification". */
  missing_for_publication: string[]
  latest_moderation: { decision: ModerationDecision; reason: string | null; created_at: string } | null
  verifications: { verification_type: VerificationType; status: VerificationStatus; reviewed_at: string | null }[]
  enquiry_counts: { pending: number; accepted: number }
  offering_rows: number
  active_fee_options: number
}

export type { LocationArea }
export interface EditableFeeOption { fee_option_id: Id; subject_id: Id; subject_name: string; teaching_mode: TeachingMode; amount_inr: Decimal; fee_unit: FeeUnit; is_active: boolean }
export interface EditableSlot { availability_id: Id; day_of_week: number; start_time: string; end_time: string; is_active: boolean }
/** get_tutor_profile_for_edit(user_id): includes inactive fees and slots. */
export interface TutorProfileForEdit {
  tutor_id: Id
  bio: string | null
  qualifications_summary: string
  experience_years: Decimal
  /** Mandatory before the profile is submitted; null until the tutor chooses one. */
  gender: Gender | null
  photo_url: string | null
  offers_home_tuition: boolean
  offers_online_tuition: boolean
  offers_tutor_home_tuition: boolean
  tutor_home_area: LocationArea | null
  time_zone: string
  profile_status: ProfileStatus
  language_ids: Id[]
  student_home_areas: LocationArea[]
  fee_options: EditableFeeOption[]
  availability: EditableSlot[]
  offering_rows: OfferingRow[]
}
/**
 * Editing any of these on a PUBLISHED profile sends it back to pending_review (fn_tutor_profile_guard).
 * Nuance: tutor_home_area (Service Area or Locality, not the landmark) only counts while offers_tutor_home_tuition is true.
 * Adding OR removing offerings (add_tutor_offerings / remove_tutor_offerings) does the same, via
 * trg_offering_review_insert / _delete, even though offerings are not a profile field. The tutor must be told.
 */
export const REVIEW_TRIGGER_FIELDS = ['bio', 'qualifications_summary', 'experience_years', 'photo_url', 'offers_home_tuition', 'offers_online_tuition', 'offers_tutor_home_tuition', 'tutor_home_area'] as const
export type ReviewTriggerField = (typeof REVIEW_TRIGGER_FIELDS)[number]
export type TutorProfilePatch = Partial<Pick<TutorProfileForEdit, Exclude<ReviewTriggerField, 'photo_url'> | 'student_home_areas'>> & { gender?: Gender }
export interface ProfilePhotoResult { photo_url: string | null; cleanup_pending: boolean }

/** add_tutor_offerings / remove_tutor_offerings(tutor_id, board_id, from_grade_id, to_grade_id, subject_ids) */
export interface OfferingChange { board_id: Id; from_grade_id: Id; to_grade_id: Id; subject_ids: Id[] }
export interface OfferingChangeResult { rows_changed: number }

export interface FeeOptionInput { subject_id: Id; teaching_mode: TeachingMode; amount_inr: number; fee_unit: FeeUnit }
export interface SlotInput { day_of_week: number; start_time: string; end_time: string }
export interface VerificationInput { verification_type: VerificationType; document_reference: string }

// ---------- admin ----------
export interface AdminQueueQuery { status?: ProfileStatus; limit?: number; offset?: number }
/** list_admin_tutor_queue. document_reference is private and visible to admins only. */
export interface AdminQueueRow {
  tutor_id: Id
  full_name: string
  profile_status: ProfileStatus
  submitted_for_review_at: string | null
  identity_status: VerificationStatus | null
  identity_document_reference: string | null
  qualification_status: VerificationStatus | null
  qualification_document_reference: string | null
  latest_decision: ModerationDecision | null
  latest_decision_at: string | null
}
export interface AdminPendingVerification { verification_id: Id; tutor_id: Id; tutor_name: string; verification_type: VerificationType; document_reference: string | null }
export interface AdminReviewRow {
  review_id: Id
  tutor_id: Id
  tutor_name: string
  parent_name: string
  rating: number
  review_text: string | null
  moderation_status: ReviewVisibility
  created_at: string
  dispute_status: DisputeStatus
  last_decision: ReviewDecision | null
  last_reason: string | null
}
export interface AdminReviewQuery { moderation_status?: ReviewVisibility | null; limit?: number; offset?: number }
export interface AdminTrialPairCount { distinct_parent_tutor_pairs: number }
export interface AdminTutorTrialPair { tutor_id: Id; tutor_name: string; distinct_parent_tutor_pairs: number }
/** GET /admin/accounts. Never carries email, phone or password data. */
export interface AdminAccountRow { user_id: Id; full_name: string; role: Role; account_status: AccountStatus; created_at: string }
export interface AdminAccountQuery { role?: Role | null; account_status?: AccountStatus | null; limit?: number; offset?: number }
/** GET /admin/enquiries: an overview only, with no message text, student name or contact details. */
export interface AdminEnquiryRow {
  enquiry_id: Id
  status: EnquiryStatus
  created_at: string
  updated_at: string
  tutor_id: Id
  tutor_name: string
  parent_name: string
  subjects: string[]
  pending_cancellation: boolean
}
export interface AdminEnquiryQuery { status?: EnquiryStatus | null; limit?: number; offset?: number }
/** GET /admin/disputes: lessons whose dispute_status is Disputed or Resolved. Read-only: no action resolves a dispute. */
export interface AdminDisputeRow {
  interaction_id: Id
  enquiry_id: Id
  interaction_type: InteractionType
  interaction_status: InteractionStatus
  dispute_status: Exclude<DisputeStatus, 'None'>
  tutor_id: Id
  tutor_name: string
  parent_name: string
  reported_at: string
  confirmed_at: string | null
}
export interface AdminDisputeQuery { dispute_status?: Exclude<DisputeStatus, 'None'>; limit?: number; offset?: number }
export type DisputeCaseStatus = 'Open' | 'Awaiting other party' | 'Under admin review' | 'Resolved' | 'Closed' | 'Withdrawn'
export type DisputeReason = 'safety' | 'harassment' | 'lesson_concern' | 'miscommunication' | 'scheduling' | 'other'
export type DisputeOutcome = 'resolved_no_violation' | 'resolved_warning_issued' | 'resolved_account_action_taken' | 'closed_insufficient_information' | 'withdrawn'
export interface DisputeEvidence { dispute_evidence_id: Id; added_by_user_id: Id; label: string; reference: string; created_at: string }
export interface DisputeResponse { responder_user_id: Id; responder_name: string; response_text: string; created_at: string }
export interface DisputeAppeal { dispute_appeal_id: Id; appellant_user_id: Id; appellant_name: string; reason: string; created_at: string }
export interface DisputeDecision { dispute_decision_id: Id; appeal_id: Id | null; reviewer_user_id: Id; reviewer_name: string; outcome: DisputeOutcome; reason: string; decided_at: string }
export interface DisputeCase {
  dispute_id: Id; enquiry_id: Id; interaction_id: Id | null
  parent_user_id: Id; parent_name: string; tutor_user_id: Id; tutor_name: string
  reporter_user_id: Id; reporter_name: string; reason: DisputeReason; description: string
  incident_at: string; is_urgent_safety: boolean; status: DisputeCaseStatus
  response_deadline: string; created_at: string; updated_at: string; withdrawn_at: string | null
  responses: DisputeResponse[]; evidence: DisputeEvidence[]; appeal: DisputeAppeal | null; decisions: DisputeDecision[]
}
export interface DisputeEvidenceInput { reference: string; label: string }
export interface CreateDisputeInput { interaction_id?: Id | null; reason: DisputeReason; description: string; incident_at: string; is_urgent_safety?: boolean; evidence?: DisputeEvidenceInput[] }
export interface DisputePageQuery { status?: DisputeCaseStatus | null; limit?: number; offset?: number }
export interface Page { limit?: number; offset?: number }
