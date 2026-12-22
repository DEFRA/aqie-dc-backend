import { describe, expect, test, vi } from 'vitest'
import { health } from '#src/routes/health.js'

describe('GET /health', () => {
  test('uses the health route configuration', () => {
    expect(health.method).toBe('GET')
    expect(health.path).toBe('/health')
  })

  test('returns success', () => {
    const h = {
      response: vi.fn((data) => data)
    }

    expect(health.handler({}, h)).toEqual({ message: 'success' })
    expect(h.response).toHaveBeenCalledWith({ message: 'success' })
  })
})
