import { beforeEach, describe, expect, it, vi } from 'vitest'

import { config } from '#src/config.js'
import { requireApiKey } from '#src/common/helpers/require-api-key.js'

describe('requireApiKey', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('allows a matching API key', () => {
    vi.spyOn(config, 'get').mockImplementation((key) =>
      key === 'cdpXApiKey' ? 'valid-key' : undefined
    )

    expect(requireApiKey({ headers: { 'x-api-key': 'valid-key' } }, {})).toBe(
      true
    )
  })

  it('rejects a missing API key', () => {
    vi.spyOn(config, 'get').mockImplementation((key) =>
      key === 'cdpXApiKey' ? 'valid-key' : undefined
    )

    expect(() => requireApiKey({ headers: {} }, {})).toThrowError(
      expect.objectContaining({
        output: expect.objectContaining({ statusCode: 401 })
      })
    )
  })

  it('rejects a mismatched API key', () => {
    vi.spyOn(config, 'get').mockImplementation((key) =>
      key === 'cdpXApiKey' ? 'valid-key' : undefined
    )

    expect(() =>
      requireApiKey({ headers: { 'x-api-key': 'wrong-key' } }, {})
    ).toThrowError(
      expect.objectContaining({
        output: expect.objectContaining({ statusCode: 401 })
      })
    )
  })

  it('fails closed when the configured key is empty', () => {
    vi.spyOn(config, 'get').mockImplementation((key) =>
      key === 'cdpXApiKey' ? '' : undefined
    )

    expect(() =>
      requireApiKey({ headers: { 'x-api-key': '' } }, {})
    ).toThrowError(
      expect.objectContaining({
        output: expect.objectContaining({ statusCode: 401 })
      })
    )
  })
})
