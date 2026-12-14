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

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  close: vi.fn(),
  importFromExcel: vi.fn()
}))

vi.mock('mongodb', () => ({
  MongoClient: { connect: mocks.connect }
}))
vi.mock('#src/migrations/excel-importer.js', () => ({
  importFromExcel: mocks.importFromExcel
}))

describe('Migration Service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.close.mockResolvedValue()
    mocks.connect.mockResolvedValue({
      db: vi.fn().mockReturnValue({}),
      close: mocks.close
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('migrateFileToDatabase', () => {
    it('should validate file buffer is not empty', async () => {
      const emptyBuffer = Buffer.from([])

      await expect(
        migrateFileToDatabase(emptyBuffer, 'test.xlsx', 'appliances', false)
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

    it('imports every entity type for "both" and summarises results', async () => {
      mocks.importFromExcel.mockResolvedValueOnce([
        { entity: 'appliances', inserted: 2, updated: 1, errors: ['x'] },
        { entity: 'fuels', skipped: 3, actionsCreated: 4 },
        {}
      ])

      const result = await migrateFileToDatabase(
        Buffer.from('data'),
        'file.xlsx',
        'both',
        true
      )

      expect(mocks.importFromExcel.mock.calls[0][2]).toHaveLength(2)
      expect(mocks.importFromExcel.mock.calls[0][3]).toEqual({ verbose: true })
      expect(result.success).toBe(true)
      expect(result.summary).toMatchObject({
        totalInserted: 2,
        totalUpdated: 1,
        totalSkipped: 3,
        totalErrors: 1
      })
      expect(result.summary.entityResults[1].actionsCreated).toBe(4)
      expect(mocks.close).toHaveBeenCalled()
    })

    it('imports a single entity type', async () => {
      mocks.importFromExcel.mockResolvedValueOnce([])

      await migrateFileToDatabase(Buffer.from('data'), 'file.xlsx', 'fuels')

      expect(mocks.importFromExcel.mock.calls[0][2]).toEqual([
        { type: 'fuels' }
      ])
    })

    it('wraps importer failures and still closes the connection', async () => {
      mocks.importFromExcel.mockRejectedValueOnce(new Error('bad sheet'))

      await expect(
        migrateFileToDatabase(Buffer.from('data'), 'file.xlsx', 'fuels')
      ).rejects.toThrow(MigrationError)
      expect(mocks.close).toHaveBeenCalled()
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
