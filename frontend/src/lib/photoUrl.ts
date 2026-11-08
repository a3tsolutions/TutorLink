/** Save-time check for the tutor's photo address (FG-010). The address is untrusted text that other people's browsers will load. */
export const PHOTO_URL_MAX = 500

/** A message when `value` is not an acceptable photo address, otherwise null. Empty is fine: initials are shown instead. */
export function photoUrlProblem(value: string): string | null {
  const v = value.trim()
  if (!v) return null
  if (v.length > PHOTO_URL_MAX) return `The photo URL is too long (at most ${PHOTO_URL_MAX} characters).`
  if (/\s/.test(v)) return 'The photo URL cannot contain spaces.'
  let url: URL
  try { url = new URL(v) } catch { return 'Enter a full web address, for example https://example.com/photo.jpg.' }
  if (url.protocol !== 'https:') return 'The photo URL must start with https://.'
  if (url.username || url.password) return 'The photo URL cannot contain a username or password.'
  return null
}
