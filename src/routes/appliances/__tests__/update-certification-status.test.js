import { describe, it, expect, beforeEach, vi } from 'vitest'
import Hapi from '@hapi/hapi'
import { updateCertificationStatus } from '../update-certification-status.js'

describe('Update Certification Status Route', () => {
  let server
  let mockDb
  let mockCollection
  let mockLogger

  beforeEach(async () => {
    mockCollection = {
      findOne: vi.fn(),
      findOneAndUpdate: vi.fn()
    }

    mockDb = {
      collection: vi.fn().mockReturnValue(mockCollection)
    }

    mockLogger = {
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn()
    }

    server = Hapi.server()
    server.ext('onRequest', (request, h) => {
      request.db = mockDb
      request.logger = mockLogger
      return h.continue
    })
    server.route(updateCertificationStatus)
    await server.initialize()
  })

  const injectPatch = (url, payload) =>
    server.inject({
      method: 'PATCH',
      url,
      payload
    })

  describe('handler', () => {
    const defaultPayload = {
      status: 'certified',
      decidedBy: { name: 'Test User', email: 'test@example.com' }
    }

    it('should return 200 with updated appliance on success', async () => {
      const appliance = {
        id: 'APP-001',
        modelName: 'Test Stove',
        englandCertification: { status: 'awaiting_decision' }
      }
      const updated = {
        ...appliance,
        englandCertification: { status: 'certified' }
      }

      mockCollection.findOne.mockResolvedValueOnce(appliance)
      mockCollection.findOneAndUpdate.mockResolvedValueOnce(updated)

      const response = await injectPatch(
        '/appliances/APP-001/certification/england',
        defaultPayload
      )

      expect(response.statusCode).toBe(200)
      expect(response.result).toEqual({
        success: true,
        data: updated
      })
    })

    it('should reject an id with invalid characters', async () => {
      const response = await injectPatch(
        '/appliances/APP_001!/certification/england',
        defaultPayload
      )

      expect(response.statusCode).toBe(400)
      expect(response.result).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid request params input'
      })
    })

    it('should reject an id that exceeds 64 characters', async () => {
      const longId = 'A'.repeat(65)

      const response = await injectPatch(
        `/appliances/${longId}/certification/england`,
        defaultPayload
      )

      expect(response.statusCode).toBe(400)
      expect(response.result).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid request params input'
      })
    })

    it('should validate country parameter', async () => {
      const response = await injectPatch(
        '/appliances/APP-001/certification/invalid-country',
        defaultPayload
      )

      expect(response.statusCode).toBe(400)
      expect(response.result).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid request params input'
      })
    })

    it('should reject an unsupported status', async () => {
      const response = await injectPatch(
        '/appliances/APP-001/certification/england',
        {
          ...defaultPayload,
          status: 'invalid-status'
        }
      )

      expect(response.statusCode).toBe(400)
      expect(response.result).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid request payload input'
      })
    })

    it('should reject unknown fields in payload', async () => {
      const response = await injectPatch(
        '/appliances/APP-001/certification/england',
        {
          ...defaultPayload,
          extraField: 'not-allowed'
        }
      )

      expect(response.statusCode).toBe(400)
      expect(response.result).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid request payload input'
      })
    })

    it('should return 404 when appliance not found', async () => {
      mockCollection.findOne.mockResolvedValueOnce(null)

      const response = await injectPatch(
        '/appliances/APP-001/certification/england',
        defaultPayload
      )

      expect(response.statusCode).toBe(404)
      expect(response.result).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'Appliance not found: APP-001'
      })
    })

    it('should return 409 for invalid status transition', async () => {
      const appliance = {
        id: 'APP-001',
        englandCertification: { status: 'revoked' }
      }

      mockCollection.findOne.mockResolvedValueOnce(appliance)

      const response = await injectPatch(
        '/appliances/APP-001/certification/england',
        defaultPayload
      )

      expect(response.statusCode).toBe(409)
      expect(response.result).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'Cannot change status from revoked to certified'
      })
    })

    it('should store the decidedBy from the payload', async () => {
      const appliance = {
        id: 'APP-001',
        englandCertification: { status: 'awaiting_decision' }
      }

      mockCollection.findOne.mockResolvedValueOnce(appliance)
      mockCollection.findOneAndUpdate.mockResolvedValueOnce({
        value: appliance
      })

      await injectPatch(
        '/appliances/APP-001/certification/england',
        defaultPayload
      )

      const updateCall = mockCollection.findOneAndUpdate.mock.calls[0]
      const updateData = updateCall[1].$set
      expect(updateData.englandCertification.decidedBy).toEqual({
        name: 'Test User',
        email: 'test@example.com'
      })
    })

    it('should require decidedBy in payload', () => {
      const { error } =
        updateCertificationStatus.options.validate.payload.validate({
          status: 'certified'
        })

      expect(error).toBeDefined()
    })

    it('should handle all valid countries', async () => {
      const countries = ['england', 'scotland', 'wales', 'northern-ireland']
      const appliance = {
        id: 'APP-001',
        englandCertification: { status: 'awaiting_decision' },
        scotlandCertification: { status: 'awaiting_decision' },
        walesCertification: { status: 'awaiting_decision' },
        nIrelandCertification: { status: 'awaiting_decision' }
      }

      for (const country of countries) {
        mockCollection.findOne.mockResolvedValueOnce(appliance)
        mockCollection.findOneAndUpdate.mockResolvedValueOnce({
          value: appliance
        })

        const response = await injectPatch(
          `/appliances/APP-001/certification/${country}`,
          defaultPayload
        )

        expect(response.statusCode).toBe(200)
      }
    })

    it('should return 500 on internal server error', async () => {
      mockCollection.findOne.mockRejectedValueOnce(new Error('Database error'))

      const response = await injectPatch(
        '/appliances/APP-001/certification/england',
        defaultPayload
      )

      expect(response.statusCode).toBe(500)
      expect(response.result).toEqual({
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'An internal server error occurred'
      })
      expect(mockLogger.error).toHaveBeenCalled()
    })

    it('should store uncertified as-is', async () => {
      const appliance = {
        id: 'APP-001',
        englandCertification: { status: 'certified' }
      }

      mockCollection.findOne.mockResolvedValueOnce(appliance)
      mockCollection.findOneAndUpdate.mockResolvedValueOnce(appliance)

      const response = await injectPatch(
        '/appliances/APP-001/certification/england',
        {
          ...defaultPayload,
          status: 'uncertified'
        }
      )

      expect(response.statusCode).toBe(200)
      const updateCall = mockCollection.findOneAndUpdate.mock.calls[0]
      const updateData = updateCall[1].$set
      expect(updateData.englandCertification.status).toBe('uncertified')
    })

    it('should require status in payload', () => {
      const { error } =
        updateCertificationStatus.options.validate.payload.validate({
          decidedBy: { name: 'Test User', email: 'test@example.com' }
        })

      expect(error).toBeDefined()
    })

    it('should return 500 when the controller throws', async () => {
      mockDb = null

      const response = await injectPatch(
        '/appliances/APP-001/certification/england',
        defaultPayload
      )

      expect(response.statusCode).toBe(500)
      expect(response.result).toEqual({
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'An internal server error occurred'
      })
      expect(mockLogger.error).toHaveBeenCalled()
    })
  })

  describe('route definition', () => {
    it('should have correct method', () => {
      expect(updateCertificationStatus.method).toBe('PATCH')
    })

    it('should have correct path', () => {
      expect(updateCertificationStatus.path).toBe(
        '/appliances/{id}/certification/{country}'
      )
    })

    it('should have tags', () => {
      expect(updateCertificationStatus.options.tags).toContain('api')
      expect(updateCertificationStatus.options.tags).toContain('appliances')
      expect(updateCertificationStatus.options.tags).toContain('certification')
    })

    it('should validate params', () => {
      expect(updateCertificationStatus.options.validate.params).toBeDefined()
    })

    it('should validate payload', () => {
      expect(updateCertificationStatus.options.validate.payload).toBeDefined()
    })
  })
})
