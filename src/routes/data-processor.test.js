/**
 * Data Processor Route - Route Handler Tests
 * Tests for HTTP endpoint and request/response handling
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { config } from '../../src/config.js'
import {
  dataProcessorRoutes,
  handleProcessFile
} from '../../src/routes/data-processor.js'
import * as dataProcessorService from '../../src/services/data-processor-service.js'
import { S3BackendError } from '../../src/services/s3-service.js'
import { requireApiKey } from '../../src/common/helpers/require-api-key.js'

const realGet = config.get.bind(config)

describe('Data Processor Route', () => {
  let mockRequest
  let mockH

  beforeEach(() => {
    mockRequest = {
      query: {},
      headers: {
        'x-cdp-request-id': 'test-request-123'
      }
    }

    mockH = {
      response: vi.fn().mockReturnThis(),
      code: vi.fn().mockReturnThis()
    }

    vi.clearAllMocks()
    vi.spyOn(config, 'get').mockImplementation((key) =>
      key === 'migration.fileName' ? 'test.csv' : realGet(key)
    )
  })

  it('requires an API key on both data processor routes', () => {
    expect(dataProcessorRoutes).toHaveLength(2)

    for (const route of dataProcessorRoutes) {
      expect(route.options.pre).toEqual([{ method: requireApiKey }])
      expect(route.options.auth).not.toBe(false)
    }
  })

  it('uses POST for the route that writes to the database', () => {
    const route = dataProcessorRoutes.find(
      ({ path }) => path === '/process-and-migrate'
    )

    expect(route.method).toBe('POST')
  })

  describe('handleProcessFile', () => {
    it('should successfully process a file', async () => {
      const mockFileBuffer = Buffer.from('test data')
      const mockResult = {
        size: 9,
        status: 'retrieved',
        nextStep: 'run processing script',
        timestamp: '2026-12-08T15:00:00Z'
      }

      vi.spyOn(dataProcessorService, 'fetchFileFromS3').mockResolvedValueOnce(
        mockFileBuffer
      )
      vi.spyOn(dataProcessorService, 'processFile').mockResolvedValueOnce(
        mockResult
      )

      const response = await handleProcessFile(mockRequest, mockH)

      expect(response).toBeDefined()
      expect(mockH.response).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          result: mockResult,
          requestId: 'test-request-123'
        })
      )
      expect(mockH.code).toHaveBeenCalledWith(200)
    })

    it('should handle S3BackendError gracefully', async () => {
      const error = new dataProcessorService.DataProcessorError('S3 failed')
      vi.spyOn(dataProcessorService, 'fetchFileFromS3').mockRejectedValueOnce(
        error
      )

      const result = await handleProcessFile(mockRequest, mockH)

      expect(result).toBeDefined()
      expect(result.output.statusCode).toBe(502)
      expect(result.output.payload.message).toContain('unavailable')
    })

    it('should handle DataProcessorError gracefully', async () => {
      const error = new dataProcessorService.DataProcessorError(
        'Processing failed'
      )
      const mockFileBuffer = Buffer.from('test data')

      vi.spyOn(dataProcessorService, 'fetchFileFromS3').mockResolvedValueOnce(
        mockFileBuffer
      )
      vi.spyOn(dataProcessorService, 'processFile').mockRejectedValueOnce(error)

      const result = await handleProcessFile(mockRequest, mockH)

      expect(result).toBeDefined()
      expect(result.output.statusCode).toBe(502)
    })

    it('should return 400 when the migration file is not configured', async () => {
      config.get.mockImplementation(() => '')

      const result = await handleProcessFile(mockRequest, mockH)

      expect(result.output.statusCode).toBe(400)
    })

    it('should map S3BackendError to 502', async () => {
      vi.spyOn(dataProcessorService, 'fetchFileFromS3').mockRejectedValueOnce(
        new S3BackendError('s3 down')
      )

      const result = await handleProcessFile(mockRequest, mockH)

      expect(result.output.statusCode).toBe(502)
    })

    it('should rethrow unexpected errors', async () => {
      vi.spyOn(dataProcessorService, 'fetchFileFromS3').mockRejectedValueOnce(
        new Error('boom')
      )

      await expect(handleProcessFile(mockRequest, mockH)).rejects.toThrow(
        'boom'
      )
    })

    it('should include request ID when not provided in headers', async () => {
      mockRequest.headers = {}
      const mockFileBuffer = Buffer.from('test data')
      const mockResult = { size: 9, status: 'retrieved' }

      vi.spyOn(dataProcessorService, 'fetchFileFromS3').mockResolvedValueOnce(
        mockFileBuffer
      )
      vi.spyOn(dataProcessorService, 'processFile').mockResolvedValueOnce(
        mockResult
      )

      const response = await handleProcessFile(mockRequest, mockH)

      expect(response).toBeDefined()
      expect(mockH.response).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: 'unknown'
        })
      )
    })
  })
})
