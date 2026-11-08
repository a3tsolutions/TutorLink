import { describe, expect, it } from 'vitest'
import { ApiError, errorFromResponse, fieldError, kindFromStatus, userMessage } from './errors'

const STATUS_KINDS: [number, string][] = [
  [400, 'validation'], [401, 'unauthenticated'], [403, 'forbidden'], [404, 'not_found'], [408, 'network'],
  [409, 'conflict'], [422, 'validation'], [429, 'rate_limited'], [500, 'server'], [502, 'server'], [504, 'server'],
  [418, 'unknown'], [301, 'unknown'], [200, 'unknown'],
]

describe('kindFromStatus', () => {
  it.each(STATUS_KINDS)('maps HTTP %i to %s', (status, kind) => {
    expect(kindFromStatus(status)).toBe(kind)
  })
})

describe('errorFromResponse', () => {
  it('reads code, trimmed message and string fields from the envelope', () => {
    const e = errorFromResponse(409, { error: { code: 'duplicate', message: '  Already exists  ', fields: { email: 'taken', n: 1 } } })
    expect(e.kind).toBe('conflict')
    expect(e.code).toBe('duplicate')
    expect(e.serverMessage).toBe('Already exists')
    expect(e.message).toBe('Already exists')
    expect(e.fields).toEqual({ email: 'taken' })
    expect(e.conflictReason).toBe('duplicate')
  })

  it('falls back to the status when the body is missing, a string or malformed', () => {
    for (const body of [null, undefined, 'oops', 42, { error: 'x' }, { error: { message: 7 } }]) {
      const e = errorFromResponse(502, body)
      expect(e.kind).toBe('server')
      expect(e.serverMessage).toBeUndefined()
      expect(e.message).toBe('Request failed with status 502')
    }
  })

  it('reports no conflict reason for other kinds', () => {
    expect(errorFromResponse(500, null).conflictReason).toBe('other')
  })
})

describe('userMessage', () => {
  it('shows server text for validation, forbidden, not_found and conflict errors', () => {
    expect(userMessage(errorFromResponse(422, { error: { message: 'Rating must be 1 to 5.' } }))).toBe('Rating must be 1 to 5.')
    expect(userMessage(errorFromResponse(403, { error: { message: 'Only the parent can do that.' } }))).toBe('Only the parent can do that.')
    expect(userMessage(errorFromResponse(404, { error: { message: 'No such enquiry.' } }))).toBe('No such enquiry.')
    expect(userMessage(errorFromResponse(409, { error: { message: 'Open enquiry exists.' } }))).toBe('Open enquiry exists.')
  })

  it('uses generic text when the server gave none', () => {
    expect(userMessage(errorFromResponse(400, null))).toBe('Some details are not valid. Please check and try again.')
    expect(userMessage(errorFromResponse(409, { error: { code: 'dependency' } }))).toBe('That is still in use by something else, so it cannot be changed yet.')
    expect(userMessage(errorFromResponse(409, { error: { code: 'overlap' } }))).toBe('That time overlaps an existing slot.')
  })

  it('never leaks server or network details', () => {
    expect(userMessage(errorFromResponse(500, { error: { message: 'relation "users" does not exist' } }))).toBe('Something went wrong on our side. Please try again in a moment.')
    expect(userMessage(new ApiError({ kind: 'network', status: 0, message: 'Failed to fetch: CORS' }))).toBe('We could not reach TutorLink. Check your connection and try again.')
    expect(userMessage(errorFromResponse(401, { error: { message: 'token abc expired' } }))).toBe('Your session has ended. Please log in again.')
  })

  it('has its own text for rate limiting and for a server timeout (408)', () => {
    expect(userMessage(errorFromResponse(429, null))).toBe('Too many requests. Please wait a moment and try again.')
    expect(userMessage(errorFromResponse(408, null))).toBe('We could not reach TutorLink. Check your connection and try again.')
  })

  it('handles errors that are not ApiError', () => {
    expect(userMessage(new Error('boom'))).toBe('Something went wrong. Please try again.')
    expect(userMessage(undefined)).toBe('Something went wrong. Please try again.')
  })
})

describe('fieldError', () => {
  it('returns the message for one field, or undefined', () => {
    const e = errorFromResponse(422, { error: { fields: { rating: 'Choose 1 to 5.' } } })
    expect(fieldError(e, 'rating')).toBe('Choose 1 to 5.')
    expect(fieldError(e, 'other')).toBeUndefined()
    expect(fieldError(new Error('x'), 'rating')).toBeUndefined()
  })
})
