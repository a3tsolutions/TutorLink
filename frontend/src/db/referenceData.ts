/**
 * REFERENCE DATA SNAPSHOT — copied verbatim from the output of `SELECT get_reference_data()`
 * on tutorlink_db (v4), exported 2026-10-29. Ids are the real database ids and are NOT contiguous.
 *
 * Do not edit by hand. To refresh, re-run get_reference_data() and regenerate this file.
 * Only active rows are exported by the function, so every row here is `is_active: true`.
 * Demo-only: in API mode this data must come from get_reference_data() at runtime instead.
 */
import type { EducationBoard, Grade, Language, Locality, Subject, SubjectLevel } from './schema'

export const REF_BOARDS: EducationBoard[] = [
  { board_id: 4, board_name: "Maharashtra State Board (SSC/HSC)", is_active: true },
  { board_id: 5, board_name: "IGCSE", is_active: true },
  { board_id: 6, board_name: "CBSE", is_active: true },
  { board_id: 7, board_name: "ICSE/CISCE", is_active: true },
  { board_id: 8, board_name: "IB", is_active: true },
  { board_id: 9, board_name: "NIOS", is_active: true },
]

export const REF_GRADES: Grade[] = [
  { grade_id: 10, grade_name: "Standard 1", sort_order: 1, education_level: "Schooling" },
  { grade_id: 4, grade_name: "Standard 2", sort_order: 2, education_level: "Schooling" },
  { grade_id: 13, grade_name: "Standard 3", sort_order: 3, education_level: "Schooling" },
  { grade_id: 14, grade_name: "Standard 4", sort_order: 4, education_level: "Schooling" },
  { grade_id: 8, grade_name: "Standard 5", sort_order: 5, education_level: "Schooling" },
  { grade_id: 15, grade_name: "Standard 6", sort_order: 6, education_level: "Schooling" },
  { grade_id: 9, grade_name: "Standard 7", sort_order: 7, education_level: "Schooling" },
  { grade_id: 5, grade_name: "Standard 8", sort_order: 8, education_level: "Schooling" },
  { grade_id: 12, grade_name: "Standard 9", sort_order: 9, education_level: "Schooling" },
  { grade_id: 6, grade_name: "Standard 10", sort_order: 10, education_level: "Schooling" },
  { grade_id: 7, grade_name: "Standard 11", sort_order: 11, education_level: "Junior College" },
  { grade_id: 11, grade_name: "Standard 12", sort_order: 12, education_level: "Junior College" },
]

export const REF_SUBJECTS: Subject[] = [
  { subject_id: 7, subject_name: "Information Technology", is_active: true },
  { subject_id: 8, subject_name: "Environmental Studies", is_active: true },
  { subject_id: 9, subject_name: "Physics", is_active: true },
  { subject_id: 10, subject_name: "Computer Science", is_active: true },
  { subject_id: 11, subject_name: "Economics", is_active: true },
  { subject_id: 12, subject_name: "Mathematics", is_active: true },
  { subject_id: 13, subject_name: "Science", is_active: true },
  { subject_id: 14, subject_name: "Business Studies", is_active: true },
  { subject_id: 15, subject_name: "Accountancy", is_active: true },
  { subject_id: 16, subject_name: "Social Studies", is_active: true },
  { subject_id: 17, subject_name: "Marathi", is_active: true },
  { subject_id: 18, subject_name: "Biology", is_active: true },
  { subject_id: 19, subject_name: "Chemistry", is_active: true },
  { subject_id: 20, subject_name: "Hindi", is_active: true },
  { subject_id: 21, subject_name: "English", is_active: true },
]

/** One row per (subject, level) pair, flattened from the `levels` array of each exported subject. */
export const REF_SUBJECT_LEVELS: SubjectLevel[] = [
  { subject_id: 7, education_level: "Junior College" },
  { subject_id: 8, education_level: "Schooling" },
  { subject_id: 9, education_level: "Junior College" },
  { subject_id: 10, education_level: "Schooling" },
  { subject_id: 11, education_level: "Junior College" },
  { subject_id: 12, education_level: "Junior College" },
  { subject_id: 12, education_level: "Schooling" },
  { subject_id: 13, education_level: "Schooling" },
  { subject_id: 14, education_level: "Junior College" },
  { subject_id: 15, education_level: "Junior College" },
  { subject_id: 16, education_level: "Schooling" },
  { subject_id: 17, education_level: "Schooling" },
  { subject_id: 18, education_level: "Junior College" },
  { subject_id: 19, education_level: "Junior College" },
  { subject_id: 20, education_level: "Schooling" },
  { subject_id: 21, education_level: "Junior College" },
  { subject_id: 21, education_level: "Schooling" },
]

export const REF_LANGUAGES: Language[] = [
  { language_id: 4, language_name: "Marathi" },
  { language_id: 5, language_name: "Gujarati" },
  { language_id: 6, language_name: "Hindi" },
  { language_id: 7, language_name: "English" },
]

export const REF_LOCALITIES: Locality[] = [
  { locality_id: 7, locality_name: "Thane West", city: "Thane", is_active: true },
  { locality_id: 8, locality_name: "Kanjurmarg", city: "Mumbai", is_active: true },
  { locality_id: 9, locality_name: "Girgaon", city: "Mumbai", is_active: true },
  { locality_id: 10, locality_name: "Vikhroli", city: "Mumbai", is_active: true },
  { locality_id: 11, locality_name: "Wadala", city: "Mumbai", is_active: true },
  { locality_id: 12, locality_name: "Kalwa", city: "Thane", is_active: true },
  { locality_id: 13, locality_name: "Ghatkopar", city: "Mumbai", is_active: true },
  { locality_id: 14, locality_name: "Sion", city: "Mumbai", is_active: true },
  { locality_id: 15, locality_name: "Juhu", city: "Mumbai", is_active: true },
  { locality_id: 16, locality_name: "Balkum", city: "Thane", is_active: true },
  { locality_id: 17, locality_name: "Vartak Nagar", city: "Thane", is_active: true },
  { locality_id: 18, locality_name: "Wagle Estate", city: "Thane", is_active: true },
  { locality_id: 19, locality_name: "Mankhurd", city: "Mumbai", is_active: true },
  { locality_id: 20, locality_name: "Mahim", city: "Mumbai", is_active: true },
  { locality_id: 21, locality_name: "Dharavi", city: "Mumbai", is_active: true },
  { locality_id: 22, locality_name: "Lower Parel", city: "Mumbai", is_active: true },
  { locality_id: 23, locality_name: "Matunga", city: "Mumbai", is_active: true },
  { locality_id: 24, locality_name: "Dahisar", city: "Mumbai", is_active: true },
  { locality_id: 25, locality_name: "Thane East", city: "Thane", is_active: true },
  { locality_id: 26, locality_name: "Kalina", city: "Mumbai", is_active: true },
  { locality_id: 27, locality_name: "Diva", city: "Thane", is_active: true },
  { locality_id: 28, locality_name: "Kapurbawdi", city: "Thane", is_active: true },
  { locality_id: 29, locality_name: "Khar", city: "Mumbai", is_active: true },
  { locality_id: 30, locality_name: "Marine Lines", city: "Mumbai", is_active: true },
  { locality_id: 31, locality_name: "Colaba", city: "Mumbai", is_active: true },
  { locality_id: 32, locality_name: "Dadar", city: "Mumbai", is_active: true },
  { locality_id: 33, locality_name: "Tardeo", city: "Mumbai", is_active: true },
  { locality_id: 34, locality_name: "Fort", city: "Mumbai", is_active: true },
  { locality_id: 35, locality_name: "Bandra", city: "Mumbai", is_active: true },
  { locality_id: 36, locality_name: "Malabar Hill", city: "Mumbai", is_active: true },
  { locality_id: 37, locality_name: "Chandivali", city: "Mumbai", is_active: true },
  { locality_id: 38, locality_name: "Mulund", city: "Mumbai", is_active: true },
  { locality_id: 39, locality_name: "Bhandup", city: "Mumbai", is_active: true },
  { locality_id: 40, locality_name: "Versova", city: "Mumbai", is_active: true },
  { locality_id: 41, locality_name: "Santacruz", city: "Mumbai", is_active: true },
  { locality_id: 42, locality_name: "Grant Road", city: "Mumbai", is_active: true },
  { locality_id: 43, locality_name: "Hiranandani Estate", city: "Thane", is_active: true },
  { locality_id: 44, locality_name: "Pokhran Road No. 2", city: "Thane", is_active: true },
  { locality_id: 45, locality_name: "Byculla", city: "Mumbai", is_active: true },
  { locality_id: 46, locality_name: "Govandi", city: "Mumbai", is_active: true },
  { locality_id: 47, locality_name: "Andheri", city: "Mumbai", is_active: true },
  { locality_id: 48, locality_name: "Borivali", city: "Mumbai", is_active: true },
  { locality_id: 49, locality_name: "Malad", city: "Mumbai", is_active: true },
  { locality_id: 50, locality_name: "Kasarvadavali", city: "Thane", is_active: true },
  { locality_id: 51, locality_name: "Kandivali", city: "Mumbai", is_active: true },
  { locality_id: 52, locality_name: "Powai", city: "Mumbai", is_active: true },
  { locality_id: 53, locality_name: "Churchgate", city: "Mumbai", is_active: true },
  { locality_id: 54, locality_name: "Worli", city: "Mumbai", is_active: true },
  { locality_id: 55, locality_name: "Manpada", city: "Thane", is_active: true },
  { locality_id: 56, locality_name: "Mumbai Central", city: "Mumbai", is_active: true },
  { locality_id: 57, locality_name: "Chembur", city: "Mumbai", is_active: true },
  { locality_id: 58, locality_name: "Prabhadevi", city: "Mumbai", is_active: true },
  { locality_id: 59, locality_name: "Vile Parle", city: "Mumbai", is_active: true },
  { locality_id: 60, locality_name: "Mumbra", city: "Thane", is_active: true },
  { locality_id: 61, locality_name: "Kurla", city: "Mumbai", is_active: true },
  { locality_id: 62, locality_name: "Panch Pakhadi", city: "Thane", is_active: true },
  { locality_id: 63, locality_name: "Jogeshwari", city: "Mumbai", is_active: true },
  { locality_id: 64, locality_name: "Goregaon", city: "Mumbai", is_active: true },
  { locality_id: 65, locality_name: "Louiswadi", city: "Thane", is_active: true },
  { locality_id: 66, locality_name: "Naupada", city: "Thane", is_active: true },
  { locality_id: 67, locality_name: "Majiwada", city: "Thane", is_active: true },
  { locality_id: 68, locality_name: "Ghodbunder Road", city: "Thane", is_active: true },
]
