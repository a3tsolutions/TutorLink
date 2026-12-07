/** Local persistence for small NON-SENSITIVE client preferences (saved tutors, compare list, search preferences). Never store passwords or tokens here. */
const PREFIX = 'tutorlink:'

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function save<T>(key: string, value: T) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    /* storage unavailable: the app keeps working in memory */
  }
}
