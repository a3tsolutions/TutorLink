import { describe, expect, it } from 'vitest'
import { PHOTO_URL_MAX, photoUrlProblem } from './photoUrl'

describe('photoUrlProblem', () => {
  it.each([
    '', '   ', 'https://example.com/photo.jpg', '  https://example.com/photo.jpg  ',
    'https://images.example.com/a/b.png?w=200&h=200#top', 'HTTPS://EXAMPLE.COM/PHOTO.JPG', 'https://example.com:8443/p.jpg',
  ])('accepts %j', (value) => {
    expect(photoUrlProblem(value)).toBeNull()
  })

  it.each([
    'http://example.com/photo.jpg', 'ftp://example.com/photo.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'file:///C:/photo.jpg',
  ])('rejects %j because it is not https', (value) => {
    expect(photoUrlProblem(value)).toBe('The photo URL must start with https://.')
  })

  it.each(['example.com/photo.jpg', '//example.com/photo.jpg', '/photos/me.jpg', 'not a url'.replace(/ /g, '_')])('rejects %j because it is not a full web address', (value) => {
    expect(photoUrlProblem(value)).toBe('Enter a full web address, for example https://example.com/photo.jpg.')
  })

  it('rejects spaces and other whitespace inside the address', () => {
    expect(photoUrlProblem('https://example.com/my photo.jpg')).toBe('The photo URL cannot contain spaces.')
    expect(photoUrlProblem('https://example.com/a\tb.jpg')).toBe('The photo URL cannot contain spaces.')
  })

  it('rejects a username or password in the address', () => {
    expect(photoUrlProblem('https://user@example.com/p.jpg')).toBe('The photo URL cannot contain a username or password.')
    expect(photoUrlProblem('https://user:secret@example.com/p.jpg')).toBe('The photo URL cannot contain a username or password.')
  })

  it('limits the length', () => {
    const base = 'https://example.com/'
    expect(photoUrlProblem(base + 'a'.repeat(PHOTO_URL_MAX - base.length))).toBeNull()
    expect(photoUrlProblem(base + 'a'.repeat(PHOTO_URL_MAX - base.length + 1))).toBe(`The photo URL is too long (at most ${PHOTO_URL_MAX} characters).`)
  })
})
