import { describe, test, expect, vi, beforeEach } from 'vitest'
import Hapi from '@hapi/hapi'
import { updateFuelCertificationStatus } from '#src/routes/fuels/update-certification-status.js'
import * as certificationController from '#src/controllers/certification-controller.js'
import { statusCodes } from '#src/common/constants/status-codes.js'

vi.mock('#src/controllers/certification-controller.js', () => ({
  updateCertificationStatus: vi.fn()
}))

const decidedBy = { name: 'Ada Lovelace', email: 'ada@example.com' }

describe('PATCH /fuels/{id}/certification/{country}', () => {
  let server
  let mockDb
  let mockLogger

  beforeEach(async () => {
    vi.clearAllMocks()

    mockDb = { collection: vi.fn() }
    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    }

    server = Hapi.server()
    server.ext('onRequest', (request, h) => {
      request.db = mockDb
      request.logger = mockLogger
      return h.continue
    })
    server.route(updateFuelCertificationStatus)
    await server.initialize()
  })

  test('updates fuel certification status and returns 200', async () => {
    const updatedFuel = {
      id: 'FUEL-001',
      englandCertification: { status: 'certified' }
    }
    certificationController.updateCertificationStatus.mockResolvedValue({
      success: true,
      data: updatedFuel
    })

    const response = await server.inject({
      method: 'PATCH',
      url: '/fuels/FUEL-001/certification/england',
      payload: {
        status: 'certified',
        decidedBy
      }
    })

    expect(response.statusCode).toBe(statusCodes.ok)
    expect(response.result).toEqual({
      success: true,
      data: updatedFuel
    })
    expect(
      certificationController.updateCertificationStatus
    ).toHaveBeenCalledWith(
      mockDb,
      'FUEL-001',
      'england',
      'certified',
      decidedBy,
      mockLogger,
      'fuel'
    )
  })

  test('accepts northern-ireland and uncertified status', async () => {
    certificationController.updateCertificationStatus.mockResolvedValue({
      success: true,
      data: { id: 'FUEL-001' }
    })

    const response = await server.inject({
      method: 'PATCH',
      url: '/fuels/FUEL-001/certification/northern-ireland',
      payload: {
        status: 'uncertified',
        decidedBy
      }
    })

    expect(response.statusCode).toBe(statusCodes.ok)
    expect(
      certificationController.updateCertificationStatus
    ).toHaveBeenCalledWith(
      mockDb,
      'FUEL-001',
      'northern-ireland',
      'uncertified',
      decidedBy,
      mockLogger,
      'fuel'
    )
  })

  test.each([
    ['NOT_FOUND', statusCodes.notFound, 'Not Found', 'Failure: NOT_FOUND'],
    [
      'INVALID_COUNTRY',
      statusCodes.badRequest,
      'Bad Request',
      'Failure: INVALID_COUNTRY'
    ],
    [
      'INVALID_TRANSITION',
      statusCodes.badRequest,
      'Bad Request',
      'Failure: INVALID_TRANSITION'
    ],
    [
      'UPDATE_FAILED',
      statusCodes.internalServerError,
      'Internal Server Error',
      'An internal server error occurred'
    ],
    [
      'INTERNAL_SERVER_ERROR',
      statusCodes.internalServerError,
      'Internal Server Error',
      'An internal server error occurred'
    ],
    [
      'UNKNOWN_ERROR_CODE',
      statusCodes.internalServerError,
      'Internal Server Error',
      'An internal server error occurred'
    ]
  ])(
    'maps controller error code %s to HTTP %i',
    async (code, expectedStatus, expectedError, expectedMessage) => {
      certificationController.updateCertificationStatus.mockResolvedValue({
        success: false,
        code,
        error: `Failure: ${code}`
      })

      const response = await server.inject({
        method: 'PATCH',
        url: '/fuels/FUEL-001/certification/scotland',
        payload: {
          status: 'certified',
          decidedBy
        }
      })

      expect(response.statusCode).toBe(expectedStatus)
      expect(response.result).toEqual({
        statusCode: expectedStatus,
        error: expectedError,
        message: expectedMessage
      })
    }
  )

  test('returns 500 and logs error when controller throws', async () => {
    const dbError = new Error('Database connection failed')
    certificationController.updateCertificationStatus.mockRejectedValue(dbError)

    const response = await server.inject({
      method: 'PATCH',
      url: '/fuels/FUEL-001/certification/wales',
      payload: {
        status: 'certified',
        decidedBy
      }
    })

    expect(response.statusCode).toBe(statusCodes.internalServerError)
    expect(response.result).toEqual({
      statusCode: statusCodes.internalServerError,
      error: 'Internal Server Error',
      message: 'An internal server error occurred'
    })
    expect(mockLogger.error).toHaveBeenCalledWith(
      dbError,
      'Error updating fuel certification status'
    )
  })

  test('returns 400 when country param is invalid', async () => {
    const response = await server.inject({
      method: 'PATCH',
      url: '/fuels/FUEL-001/certification/france',
      payload: {
        status: 'certified',
        decidedBy
      }
    })

    expect(response.statusCode).toBe(statusCodes.badRequest)
    expect(
      certificationController.updateCertificationStatus
    ).not.toHaveBeenCalled()
  })

  test('returns 400 when status payload is invalid', async () => {
    const response = await server.inject({
      method: 'PATCH',
      url: '/fuels/FUEL-001/certification/england',
      payload: {
        status: 'awaiting_decision',
        decidedBy
      }
    })

    expect(response.statusCode).toBe(statusCodes.badRequest)
    expect(
      certificationController.updateCertificationStatus
    ).not.toHaveBeenCalled()
  })

  test('returns 400 when decidedBy is missing or invalid', async () => {
    const response = await server.inject({
      method: 'PATCH',
      url: '/fuels/FUEL-001/certification/england',
      payload: {
        status: 'certified',
        decidedBy: { name: 'Ada', email: 'not-an-email' }
      }
    })

    expect(response.statusCode).toBe(statusCodes.badRequest)
    expect(
      certificationController.updateCertificationStatus
    ).not.toHaveBeenCalled()
  })

  test('returns 400 when payload contains unknown fields', async () => {
    const response = await server.inject({
      method: 'PATCH',
      url: '/fuels/FUEL-001/certification/england',
      payload: {
        status: 'certified',
        decidedBy,
        extraField: 'not-allowed'
      }
    })

    expect(response.statusCode).toBe(statusCodes.badRequest)
    expect(
      certificationController.updateCertificationStatus
    ).not.toHaveBeenCalled()
  })
})
