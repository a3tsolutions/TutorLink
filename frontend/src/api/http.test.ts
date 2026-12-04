import { afterEach, describe, expect, it, vi } from 'vitest'
import { http } from './http'

afterEach(() => vi.unstubAllGlobals())

describe('multipart requests', () => {
  it('sends FormData with cookies and lets the browser set the multipart boundary', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }))
    vi.stubGlobal('window', { location: { origin: 'http://localhost:5173' } })
    vi.stubGlobal('fetch', fetchMock)
    const form = new FormData()
    form.set('verification_type', 'identity')
    form.set('file', 'mock PDF contents')

    await http.postForm<void>('/me/tutor/verifications/upload', form)

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.credentials).toBe('include')
    expect(init?.body).toBe(form)
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false)
  })
})
