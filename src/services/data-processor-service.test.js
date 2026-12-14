/**
 * S3 Data Processor Service - Integration Tests
 * Tests for file retrieval and processing workflow
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  fetchFileFromS3,
  processFile,
  migrateFile,
  processAndMigrateFile,
  DataProcessorError
} from '../../src/services/data-processor-service.js'
import * as s3Service from '../../src/services/s3-service.js'
import * as migrationService from '../../src/services/migration-service.js'

describe('Data Processor Service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('fetchFileFromS3', () => {
    it('should successfully fetch a file from S3', async () => {
      const mockFileBuffer = Buffer.from('test,data\n1,2')
      vi.spyOn(s3Service, 'getFileFromS3').mockResolvedValueOnce(mockFileBuffer)

      const result = await fetchFileFromS3('test-bucket', 'example.csv')

      expect(result).toEqual(mockFileBuffer)
      expect(s3Service.getFileFromS3).toHaveBeenCalledWith(
        'test-bucket',
        'example.csv'
      )
    })

    it('should re-throw S3BackendError when S3 service fails', async () => {
      const error = new s3Service.S3BackendError('S3 connection failed')
      vi.spyOn(s3Service, 'getFileFromS3').mockRejectedValueOnce(error)

      await expect(
        fetchFileFromS3('test-bucket', 'example.csv')
      ).rejects.toThrow(s3Service.S3BackendError)
    })

    it('should wrap other errors in DataProcessorError', async () => {
      const error = new Error('Unexpected error')
      vi.spyOn(s3Service, 'getFileFromS3').mockRejectedValueOnce(error)

      await expect(
        fetchFileFromS3('test-bucket', 'example.csv')
      ).rejects.toThrow(DataProcessorError)
    })
  })

  describe('processFile', () => {
    it('should process file and return metadata', async () => {
      const mockFileBuffer = Buffer.from('test,data\n1,2\n3,4')

      const result = await processFile(mockFileBuffer)

      expect(result).toHaveProperty('size', mockFileBuffer.length)
      expect(result).toHaveProperty('status', 'retrieved')
      expect(result).toHaveProperty('nextStep', 'run processing script')
      expect(result).toHaveProperty('timestamp')
    })

    it('should return timestamp in ISO format', async () => {
      const mockFileBuffer = Buffer.from('test')
      const before = new Date()

      const result = await processFile(mockFileBuffer)
      const resultTime = new Date(result.timestamp)

      const after = new Date()

      expect(resultTime.getTime()).toBeGreaterThanOrEqual(before.getTime())
      expect(resultTime.getTime()).toBeLessThanOrEqual(after.getTime())
    })
  })

  describe('migrateFile', () => {
    it('should successfully migrate file to database', async () => {
      const mockFileBuffer = Buffer.from('test data')
      const mockMigrationResult = {
        success: true,
        summary: {
          totalInserted: 10,
          totalUpdated: 5,
          totalSkipped: 2,
          totalErrors: 0
        }
      }

      vi.spyOn(migrationService, 'migrateFileToDatabase').mockResolvedValueOnce(
        mockMigrationResult
      )

      const result = await migrateFile(
        mockFileBuffer,
        'test.xlsx',
        'appliances',
        true
      )

      expect(result).toEqual(mockMigrationResult)
      expect(migrationService.migrateFileToDatabase).toHaveBeenCalledWith(
        mockFileBuffer,
        'test.xlsx',
        'appliances',
        true
      )
    })

    it('should handle migration errors', async () => {
      const mockFileBuffer = Buffer.from('test data')
      const error = new migrationService.MigrationError('Migration failed')

      vi.spyOn(migrationService, 'migrateFileToDatabase').mockRejectedValueOnce(
        error
      )

      await expect(
        migrateFile(mockFileBuffer, 'test.xlsx', 'appliances', true)
      ).rejects.toThrow(migrationService.MigrationError)
    })
  })

  describe('processAndMigrateFile', () => {
    it('should process without migration when disabled', async () => {
      const mockFileBuffer = Buffer.from('test data')

      const result = await processAndMigrateFile(mockFileBuffer, 'test.xlsx', {
        enableMigration: false
      })

      expect(result.migrationResult).toBeNull()
      expect(result.migrationEnabled).toBe(false)
      expect(result.processResult).toBeDefined()
    })

    it('should process and migrate when enabled', async () => {
      const mockFileBuffer = Buffer.from('test data')
      const mockMigrationResult = {
        success: true,
        summary: {
          totalInserted: 10,
          totalUpdated: 5,
          totalSkipped: 2,
          totalErrors: 0
        }
      }

      vi.spyOn(migrationService, 'migrateFileToDatabase').mockResolvedValueOnce(
        mockMigrationResult
      )

      const result = await processAndMigrateFile(mockFileBuffer, 'test.xlsx', {
        enableMigration: true,
        entityType: 'appliances',
        verbose: true
      })

      expect(result.migrationResult).toEqual(mockMigrationResult)
      expect(result.migrationEnabled).toBe(true)
      expect(result.processResult).toBeDefined()
    })
  })

  describe('failure paths', () => {
    it('wraps processFile failures in DataProcessorError', async () => {
      vi.spyOn(Date.prototype, 'toISOString').mockImplementationOnce(() => {
        throw new Error('clock broke')
      })

      await expect(processFile(Buffer.from('x'))).rejects.toThrow(
        DataProcessorError
      )
    })
    it('wraps unexpected migration failures in DataProcessorError', async () => {
      vi.spyOn(migrationService, 'migrateFileToDatabase').mockRejectedValueOnce(
        new Error('disk full')
      )

      await expect(migrateFile(Buffer.from('x'), 'test.xlsx')).rejects.toThrow(
        DataProcessorError
      )
    })

    it('rethrows when migration fails inside processAndMigrateFile', async () => {
      vi.spyOn(migrationService, 'migrateFileToDatabase').mockRejectedValueOnce(
        new Error('disk full')
      )

      await expect(
        processAndMigrateFile(Buffer.from('x'), 'test.xlsx', {
          enableMigration: true
        })
      ).rejects.toThrow(DataProcessorError)
    })

    it('defaults options when none are given', async () => {
      const result = await processAndMigrateFile(Buffer.from('x'), 'test.xlsx')

      expect(result.migrationEnabled).toBe(false)
    })
  })

  describe('Error Handling', () => {
    it('should have DataProcessorError with proper structure', () => {
      const error = new DataProcessorError('Test error', {
        status: 500
      })

      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe('DataProcessorError')
      expect(error.message).toBe('Test error')
      expect(error.status).toBe(500)
    })

    it('should include cause in error when provided', () => {
      const originalError = new Error('Original error')
      const error = new DataProcessorError('Wrapped error', {
        cause: originalError
      })

      expect(error.cause).toEqual(originalError)
    })
  })
})
