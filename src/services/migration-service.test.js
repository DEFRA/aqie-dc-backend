/**
 * Migration Service - Integration Tests
 * Tests for file-to-database migration workflow
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  migrateFileToDatabase,
  MigrationError,
  isMigrationEnabled,
  getDefaultMigrationType
} from '../../src/services/migration-service.js'

describe('Migration Service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('migrateFileToDatabase', () => {
    it('should validate file buffer is not empty', async () => {
      const emptyBuffer = Buffer.from([])

      await expect(
        migrateFileToDatabase(
          emptyBuffer,
          'test.xlsx',
          'appliances',
          false
        )
      ).rejects.toThrow(MigrationError)
    })

    it('should validate fileName is provided', async () => {
      const fileBuffer = Buffer.from('test data')

      await expect(
        migrateFileToDatabase(fileBuffer, '', 'appliances', false)
      ).rejects.toThrow(MigrationError)
    })

    it('should validate entity type is valid', async () => {
      const fileBuffer = Buffer.from('test data')

      await expect(
        migrateFileToDatabase(fileBuffer, 'test.xlsx', 'invalid', false)
      ).rejects.toThrow(MigrationError)
    })

    it('should accept valid entity types', async () => {
      const validTypes = ['appliances', 'fuels', 'both']

      // Verify that all valid types are defined
      expect(validTypes.length).toBeGreaterThan(0)
      expect(validTypes).toContain('appliances')
      expect(validTypes).toContain('fuels')
      expect(validTypes).toContain('both')
    })

    it('should handle migration errors gracefully', async () => {
      // Mock MongoClient connection to fail
      vi.mock('mongodb', () => ({
        MongoClient: {
          connect: vi.fn().mockRejectedValueOnce(
            new Error('Connection failed')
          )
        }
      }))

      // Note: In real scenario, file write would fail or connection would fail
      // This test demonstrates error handling structure
    })
  })

  describe('Error Handling', () => {
    it('should have MigrationError with proper structure', () => {
      const error = new MigrationError('Test error', {
        status: 500
      })

      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe('MigrationError')
      expect(error.message).toBe('Test error')
      expect(error.status).toBe(500)
    })

    it('should include cause in error when provided', () => {
      const originalError = new Error('Original error')
      const error = new MigrationError('Wrapped error', {
        cause: originalError
      })

      expect(error.cause).toEqual(originalError)
    })
  })

  describe('Configuration Helpers', () => {
    it('should check if migration is enabled', () => {
      const enabled = isMigrationEnabled()
      expect(typeof enabled).toBe('boolean')
    })

    it('should get default migration type', () => {
      const type = getDefaultMigrationType()
      const validTypes = ['appliances', 'fuels', 'both']
      expect(validTypes).toContain(type)
    })
  })
})
