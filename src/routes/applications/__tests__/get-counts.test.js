import { beforeEach, describe, expect, test, vi } from 'vitest'
import Boom from '@hapi/boom'
import { getCounts } from '#src/routes/applications/get-counts.js'
import { getCounts as getCountsController } from '#src/controllers/applications-controller.js'
import { statusCodes } from '#src/common/constants/status-codes.js'

vi.mock('#src/controllers/applications-controller.js', () => ({
  getCounts: vi.fn()
}))

describe('GET /applications/counts', () => {
  let request
  let h

  beforeEach(() => {
    request = {
      db: {},
      logger: {
        error: vi.fn()
      }
    }
    h = {
      response: vi.fn((data) => ({
        code: vi.fn((code) => ({ ...data, statusCode: code }))
      }))
    }
  })

  test('returns counts successfully', async () => {
    const counts = {
      appliance: { new: 2, inProgress: 1, records: 3 },
      fuel: { new: 1, inProgress: 0, records: 1 }
    }
    getCountsController.mockResolvedValue(counts)

    const result = await getCounts.handler(request, h)

    expect(getCountsController).toHaveBeenCalledWith(request.db, request.logger)
    expect(h.response).toHaveBeenCalledWith(counts)
    expect(result.statusCode).toBe(statusCodes.ok)
  })

  test('rethrows Boom errors', async () => {
    const boomError = Boom.badRequest('Invalid request')
    getCountsController.mockRejectedValue(boomError)

    await expect(getCounts.handler(request, h)).rejects.toThrow()
  })

  test('returns a bad gateway for upstream failures', async () => {
    const error = new Error('Service unavailable')
    error.status = 503
    getCountsController.mockRejectedValue(error)

    const result = await getCounts.handler(request, h)

    expect(result.isBoom).toBe(true)
    expect(result.output.statusCode).toBe(statusCodes.badGateway)
  })

  test('returns an internal server error for generic failures', async () => {
    const error = new Error('Database failure')
    getCountsController.mockRejectedValue(error)

    const result = await getCounts.handler(request, h)

    expect(request.logger.error).toHaveBeenCalledWith(
      error,
      'Failed to fetch counts'
    )
    expect(result.isBoom).toBe(true)
    expect(result.output.statusCode).toBe(statusCodes.internalServerError)
  })

  test('uses GET method and the counts route path', () => {
    expect(getCounts.method).toBe('GET')
    expect(getCounts.path).toBe('/applications/counts')
  })
})
