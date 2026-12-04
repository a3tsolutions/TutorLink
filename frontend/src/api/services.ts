/**
 * Typed service layer. Screens call `api.*` and nothing else: no fetch, no SQL, no table names.
 *
 * THE ENDPOINTS BELOW ARE A PROPOSED CONTRACT, NOT EXISTING ONES. The database description defines
 * functions and tables, not HTTP routes. Every path here is what the backend developer is asked to
 * implement (see API_CONTRACT_MATRIX.md in the repo root) and may be renamed in this one file.
 *
 * Identity rule: no method takes a user id for authorization. The backend derives the caller from
 * its verified session and passes that user's id to the database functions itself. Ids that appear
 * below (tutor_id, enquiry_id, ...) identify the RESOURCE, and the backend must check ownership.
 */
import { http } from './http'
import { isApiError } from './errors'
import type { Id } from './ids'
import type {
  AdminAccountQuery, AdminAccountRow, AdminDisputeQuery, AdminDisputeRow, AdminEnquiryQuery, AdminEnquiryRow, AccountStatus,
  AdminPendingVerification, AdminQueueQuery, AdminQueueRow, AdminReviewQuery, AdminReviewRow, ContactMethod, MessageResponse,
  CreateEnquiryInput, EnquiryThread, FeeOptionInput, InboxQuery, InboxRow, InteractionStatus, InteractionType, AdminTrialPairCount, AdminTutorTrialPair,
  LevelSubject, LoginInput, ModerationDecision, MyReviewRow, OfferingChange, OfferingChangeResult, OfferingRow, Page, PublicTutorProfile,
  ReferenceData, ReviewDecision, SearchParams, SessionUser, SignUpInput, SlotInput, StudentInput, StudentRow, TutorDashboard,
  TutorProfileForEdit, TutorProfilePatch, ProfilePhotoResult, TutorSearchRow, VerificationInput, VerificationStatus, EducationLevel, EditableFeeOption, EditableSlot,
  CreateDisputeInput, DisputeCase, DisputePageQuery, DisputeOutcome,
} from './types'

export interface TutorLinkApi {
  auth: {
    signUp(input: SignUpInput): Promise<MessageResponse>
    requestPasswordReset(email: string): Promise<MessageResponse>
    completePasswordReset(token: string, password: string): Promise<MessageResponse>
    verifyEmail(token: string): Promise<MessageResponse>
    resendVerificationEmail(): Promise<MessageResponse>
    login(input: LoginInput): Promise<SessionUser>
    logout(): Promise<void>
    /** Restores the session on page load. Resolves null when nobody is signed in (401 is not an error here). */
    currentUser(): Promise<SessionUser | null>
  }
  reference: {
    /** get_reference_data(): one call fills every dropdown. Ids are not contiguous: never hardcode them. */
    get(): Promise<ReferenceData>
    /** list_subjects_for_level(education_level) */
    subjectsForLevel(level: EducationLevel): Promise<LevelSubject[]>
  }
  discovery: {
    /** search_tutors(...) */
    search(params: SearchParams): Promise<TutorSearchRow[]>
    /** get_public_tutor_profile(tutor_id) */
    profile(tutorId: Id): Promise<PublicTutorProfile>
  }
  parent: {
    /** list_parent_students */
    students(): Promise<StudentRow[]>
    createStudent(input: StudentInput): Promise<{ student_id: Id }>
    updateStudent(studentId: Id, input: StudentInput): Promise<void>
    deleteStudent(studentId: Id): Promise<void>
    setContactMethod(method: ContactMethod | null): Promise<void>
    /** GET /me/reviews: the signed-in parent's own reviews only (hidden ones included). */
    myReviews(): Promise<MyReviewRow[]>
  }
  enquiries: {
    /** list_my_enquiries (both roles; my_role says which) */
    inbox(query?: InboxQuery): Promise<InboxRow[]>
    /** get_enquiry_thread */
    thread(enquiryId: Id): Promise<EnquiryThread>
    create(input: CreateEnquiryInput): Promise<{ enquiry_id: Id }>
    /** 'Message' for either party; 'Accepted' / 'Declined' for the tutor on a Pending enquiry. */
    respond(enquiryId: Id, type: 'Message' | 'Accepted' | 'Declined', text?: string): Promise<void>
    /** Parent withdraws a Pending enquiry (status Cancelled). Accepted enquiries need requestCancellation. */
    withdraw(enquiryId: Id): Promise<void>
    /** Closes an Accepted enquiry. The backend decides who may. */
    close(enquiryId: Id): Promise<void>
    requestCancellation(enquiryId: Id, reason?: string): Promise<void>
    /** The OTHER party decides. Confirmed cancels the enquiry. */
    decideCancellation(requestId: Id, decision: 'Confirmed' | 'Rejected'): Promise<void>
    reportInteraction(enquiryId: Id, type: InteractionType, status: InteractionStatus): Promise<{ interaction_id: Id }>
    proposeTrialSchedule(enquiryId: Id, scheduledAt: string): Promise<{ interaction_id: Id }>
    replaceTrialSchedule(interactionId: Id, scheduledAt: string): Promise<void>
    confirmTrialSchedule(interactionId: Id): Promise<void>
    recordTrialOutcome(interactionId: Id, outcome: 'Completed' | 'Cancelled' | 'Not Held'): Promise<void>
    updateInteractionStatus(interactionId: Id, status: InteractionStatus): Promise<void>
    confirmInteraction(interactionId: Id): Promise<void>
    /** UNCONFIRMED: the description gives dispute_status values but no rule for who may raise a dispute. */
    disputeInteraction(interactionId: Id, input: CreateDisputeInput): Promise<DisputeCase>
    disputes(enquiryId: Id): Promise<DisputeCase[]>
    createDispute(enquiryId: Id, input: CreateDisputeInput): Promise<DisputeCase>
    respondToDispute(disputeId: Id, response_text: string, evidence?: {reference:string;label:string}[]): Promise<void>
    appealDispute(disputeId: Id, reason: string): Promise<void>
    withdrawDispute(disputeId: Id): Promise<void>
    writeReview(interactionId: Id, rating: number, text?: string): Promise<{ review_id: Id }>
  }
  tutor: {
    /** get_tutor_dashboard */
    dashboard(): Promise<TutorDashboard>
    /** get_tutor_profile_for_edit */
    profileForEdit(): Promise<TutorProfileForEdit>
    /** UPDATE tutor_profiles. Resolves with the status after the update (may be pending_review). */
    updateProfile(patch: TutorProfilePatch): Promise<{ profile_status: TutorProfileForEdit['profile_status'] }>
    uploadProfilePhoto(file: File): Promise<ProfilePhotoResult>
    deleteProfilePhoto(): Promise<ProfilePhotoResult>
    /** UPDATE profile_status = 'pending_review'. The result is whatever the database decided. */
    submitForReview(): Promise<{ profile_status: TutorProfileForEdit['profile_status'] }>
    /** get_tutor_offering_rows */
    offeringRows(): Promise<OfferingRow[]>
    /** add_tutor_offerings: returns how many (board, class, subject) rows were new. */
    addOfferings(change: OfferingChange): Promise<OfferingChangeResult>
    /** remove_tutor_offerings */
    removeOfferings(change: OfferingChange): Promise<OfferingChangeResult>
    setLanguages(languageIds: Id[]): Promise<void>
    setServiceAreas(localityIds: Id[]): Promise<void>
    addFeeOption(input: FeeOptionInput): Promise<EditableFeeOption>
    setFeeOptionActive(feeOptionId: Id, active: boolean): Promise<void>
    addSlot(input: SlotInput): Promise<EditableSlot>
    /** Slots are retired with is_active = false, never deleted. */
    retireSlot(availabilityId: Id): Promise<void>
    submitVerification(input: VerificationInput): Promise<void>
    uploadVerification(type: 'identity' | 'qualification', file: File): Promise<void>
  }
  admin: {
    /** list_admin_tutor_queue (TL403 unless admin) */
    tutorQueue(query?: AdminQueueQuery): Promise<AdminQueueRow[]>
    /** list_admin_pending_verifications */
    pendingVerifications(page?: Page): Promise<AdminPendingVerification[]>
    /** list_admin_reviews */
    reviews(query?: AdminReviewQuery): Promise<AdminReviewRow[]>
    trialPairCount(): Promise<AdminTrialPairCount>
    tutorTrialPairs(page?: Page): Promise<AdminTutorTrialPair[]>
    decideVerification(verificationId: Id, status: Exclude<VerificationStatus, 'pending'>): Promise<void>
    verificationDocumentUrl(verificationId: Id): Promise<{ url: string; expires_in: number }>
    /** INSERT profile_moderation_records; reason required for rejected / changes_requested. */
    moderateProfile(tutorId: Id, decision: ModerationDecision, reason?: string): Promise<void>
    /** UPDATE profile_status = 'published'. Allowed only from pending_review; the error lists what is missing. */
    publishProfile(tutorId: Id): Promise<void>
    /** INSERT review_moderation_records; reason required for 'hide'. */
    moderateReview(reviewId: Id, decision: ReviewDecision, reason?: string): Promise<void>
    /** GET /admin/accounts: id, name, role, status and sign-up date. Never email, phone or password data. */
    accounts(query?: AdminAccountQuery): Promise<AdminAccountRow[]>
    /** PATCH /admin/accounts/{id}: suspend or reactivate an account. The server refuses your own account and suspending the last active admin. */
    setAccountStatus(userId: Id, status: AccountStatus): Promise<void>
    /** GET /admin/enquiries: overview rows only (no message text, student name or contact details). */
    enquiries(query?: AdminEnquiryQuery): Promise<AdminEnquiryRow[]>
    /** Legacy interaction flags and full dispute cases are separate records for compatibility. */
    disputes(query?: AdminDisputeQuery): Promise<AdminDisputeRow[]>
    disputeCases(query?: DisputePageQuery): Promise<DisputeCase[]>
    disputeCase(id: Id): Promise<DisputeCase>
    startDisputeReview(id: Id): Promise<void>
    decideDispute(id: Id, outcome: DisputeOutcome, reason: string): Promise<void>
    decideDisputeAppeal(id: Id, appealId: Id, outcome: DisputeOutcome, reason: string): Promise<void>
    createDisputeFromReport(enquiryId: Id, reporterId: Id, input: CreateDisputeInput): Promise<DisputeCase>
  }
}

const enc = encodeURIComponent

export function createHttpApi(): TutorLinkApi {
  return {
    auth: {
      signUp: (input) => http.post('/auth/register', input, { skipUnauthorizedHook: true }),
      requestPasswordReset: (email) => http.post('/auth/password-reset', { email }, { skipUnauthorizedHook: true }),
      completePasswordReset: (token, password) => http.post('/auth/password-reset/confirm', { token, password }, { skipUnauthorizedHook: true }),
      verifyEmail: (token) => http.post('/auth/verify-email', { token }, { skipUnauthorizedHook: true }),
      resendVerificationEmail: () => http.post('/auth/verification-email', undefined, { skipUnauthorizedHook: true }),
      login: (input) => http.post('/auth/login', input, { skipUnauthorizedHook: true }),
      logout: () => http.post('/auth/logout', undefined, { skipUnauthorizedHook: true }),
      currentUser: async () => {
        try { return await http.get<SessionUser>('/auth/me', { skipUnauthorizedHook: true }) } catch (e) {
          if (isApiError(e) && e.kind === 'unauthenticated') return null
          throw e
        }
      },
    },
    reference: {
      get: () => http.get('/reference-data'),
      subjectsForLevel: (level) => http.get('/reference-data/subjects', { query: { education_level: level } }),
    },
    discovery: {
      search: (p) => http.get('/tutors/search', { query: { ...p } }),
      profile: (id) => http.get(`/tutors/${enc(id)}`),
    },
    parent: {
      students: () => http.get('/me/students'),
      createStudent: (input) => http.post('/me/students', input),
      updateStudent: (id, input) => http.put(`/me/students/${enc(id)}`, input),
      deleteStudent: (id) => http.delete(`/me/students/${enc(id)}`),
      setContactMethod: (method) => http.patch('/me/parent-profile', { preferred_contact_method: method }),
      myReviews: () => http.get('/me/reviews'),
    },
    enquiries: {
      inbox: (q) => http.get('/me/enquiries', { query: { ...q } }),
      thread: (id) => http.get(`/me/enquiries/${enc(id)}`),
      create: (input) => http.post('/enquiries', input),
      respond: (id, type, text) => http.post(`/enquiries/${enc(id)}/responses`, { response_type: type, response_text: text ?? null }),
      withdraw: (id) => http.post(`/enquiries/${enc(id)}/withdraw`),
      close: (id) => http.post(`/enquiries/${enc(id)}/close`),
      requestCancellation: (id, reason) => http.post(`/enquiries/${enc(id)}/cancellation-requests`, { reason: reason ?? null }),
      decideCancellation: (rid, decision) => http.post(`/cancellation-requests/${enc(rid)}/decision`, { decision }),
      reportInteraction: (id, type, status) => http.post(`/enquiries/${enc(id)}/interactions`, { interaction_type: type, interaction_status: status }),
      proposeTrialSchedule: (id, scheduledAt) => http.post(`/enquiries/${enc(id)}/trial-schedule`, { scheduled_at: scheduledAt }),
      replaceTrialSchedule: (id, scheduledAt) => http.patch(`/interactions/${enc(id)}/trial-schedule`, { scheduled_at: scheduledAt }),
      confirmTrialSchedule: (id) => http.post(`/interactions/${enc(id)}/trial-schedule/confirm`),
      recordTrialOutcome: (id, outcome) => http.post(`/interactions/${enc(id)}/trial-outcome`, { outcome }),
      updateInteractionStatus: (id, status) => http.patch(`/interactions/${enc(id)}`, { interaction_status: status }),
      confirmInteraction: (id) => http.post(`/interactions/${enc(id)}/confirm`),
      disputeInteraction: (id, input) => http.post(`/interactions/${enc(id)}/dispute`, input),
      disputes: (id) => http.get(`/enquiries/${enc(id)}/disputes`),
      createDispute: (enquiryId, input) => http.post(`/enquiries/${enc(enquiryId)}/disputes`, input),
      respondToDispute: (id, response_text, evidence = []) => http.post(`/disputes/${enc(id)}/responses`, { response_text, evidence }),
      appealDispute: (id, reason) => http.post(`/disputes/${enc(id)}/appeals`, { reason }),
      withdrawDispute: (id) => http.post(`/disputes/${enc(id)}/withdraw`),
      writeReview: (id, rating, text) => http.post(`/interactions/${enc(id)}/review`, { rating, review_text: text ?? null }),
    },
    tutor: {
      dashboard: () => http.get('/me/tutor/dashboard'),
      profileForEdit: () => http.get('/me/tutor/profile'),
      updateProfile: (patch) => http.patch('/me/tutor/profile', patch),
      uploadProfilePhoto: (file) => { const form = new FormData(); form.set('file', file); return http.postForm('/me/tutor/profile/photo', form) },
      deleteProfilePhoto: () => http.delete('/me/tutor/profile/photo'),
      submitForReview: () => http.post('/me/tutor/submit'),
      offeringRows: () => http.get('/me/tutor/offerings'),
      addOfferings: (c) => http.post('/me/tutor/offerings', c),
      removeOfferings: (c) => http.post('/me/tutor/offerings/remove', c),
      setLanguages: (ids) => http.put('/me/tutor/languages', { language_ids: ids }),
      setServiceAreas: (ids) => http.put('/me/tutor/service-areas', { locality_ids: ids }),
      addFeeOption: (input) => http.post('/me/tutor/fee-options', input),
      setFeeOptionActive: (id, active) => http.patch(`/me/tutor/fee-options/${enc(id)}`, { is_active: active }),
      addSlot: (input) => http.post('/me/tutor/availability', input),
      retireSlot: (id) => http.patch(`/me/tutor/availability/${enc(id)}`, { is_active: false }),
      submitVerification: (input) => http.post('/me/tutor/verifications', input),
      uploadVerification: (type, file) => {
        const form = new FormData()
        form.set('verification_type', type)
        form.set('file', file)
        return http.postForm<void>('/me/tutor/verifications/upload', form)
      },
    },
    admin: {
      tutorQueue: (q) => http.get('/admin/tutors', { query: { ...q } }),
      pendingVerifications: (p) => http.get('/admin/verifications/pending', { query: { ...p } }),
      reviews: (q) => http.get('/admin/reviews', { query: { ...q } }),
      trialPairCount: () => http.get('/admin/trial-pairs'),
      tutorTrialPairs: (page) => http.get('/admin/trial-pairs/tutors', { query: { ...page } }),
      decideVerification: (id, status) => http.patch(`/admin/verifications/${enc(id)}`, { status }),
      verificationDocumentUrl: (id) => http.get(`/admin/verifications/${enc(id)}/document`),
      moderateProfile: (id, decision, reason) => http.post(`/admin/tutors/${enc(id)}/moderation`, { decision, reason: reason ?? null }),
      publishProfile: (id) => http.post(`/admin/tutors/${enc(id)}/publish`),
      moderateReview: (id, decision, reason) => http.post(`/admin/reviews/${enc(id)}/moderation`, { decision, reason: reason ?? null }),
      accounts: (q) => http.get('/admin/accounts', { query: { ...q } }),
      setAccountStatus: (id, status) => http.patch(`/admin/accounts/${enc(id)}`, { account_status: status }),
      enquiries: (q) => http.get('/admin/enquiries', { query: { ...q } }),
      disputes: (q) => http.get('/admin/disputes', { query: { ...q } }),
      disputeCases: (q) => http.get('/admin/disputes/cases', { query: { ...q } }),
      disputeCase: (id) => http.get(`/admin/disputes/cases/${enc(id)}`),
      startDisputeReview: (id) => http.post(`/admin/disputes/cases/${enc(id)}/review`),
      decideDispute: (id, outcome, reason) => http.post(`/admin/disputes/cases/${enc(id)}/decision`, { outcome, reason }),
      decideDisputeAppeal: (id, appealId, outcome, reason) => http.post(`/admin/disputes/cases/${enc(id)}/appeals/${enc(appealId)}/decision`, { outcome, reason }),
      createDisputeFromReport: (enquiryId, reporterId, input) => http.post(`/admin/disputes/enquiries/${enc(enquiryId)}`, { ...input, reporter_user_id: reporterId }),
    },
  }
}
