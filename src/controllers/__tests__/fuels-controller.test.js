import { describe, test, expect, beforeEach, vi } from 'vitest'

import {
  createFuel,
  getAllFuels,
  getAdminFuels,
  getFuelById,
  updateFuel,
  deleteFuel,
  getAdminFuelById
} from '#src/controllers/fuels-controller.js'

import {
  generateNextId,
  getFullAddress
} from '#src/common/helpers/data-transformer.js'
import {
  findCertified,
  findLastCertifiedDate
} from '#src/common/helpers/certification.js'

// generateNextId is non-deterministic (uses crypto), so it's mocked here.
// findCertified/getFullAddress run for real so tests exercise the actual
// mapping logic instead of asserting on fake data.
vi.mock('#src/common/helpers/data-transformer.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    generateNextId: vi.fn(),
    getFullAddress: vi.fn()
  }
})

vi.mock('#src/common/helpers/certification.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    findCertified: vi.fn(),
    findLastCertifiedDate: vi.fn()
  }
})

describe('fuels-controller', () => {
  let db
  let collection
  let applicationsCollection
  let mockLogger

  beforeEach(() => {
    mockLogger = {
      info: vi.fn(),
      error: vi.fn()
    }

    collection = {
      insertOne: vi.fn(),
      findOne: vi.fn(),
      updateOne: vi.fn(),
      deleteOne: vi.fn(),
      countDocuments: vi.fn(),
      find: vi.fn()
    }

    applicationsCollection = {
      find: vi.fn().mockReturnValue({
        project: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([])
        })
      })
    }

    db = {
      collection: vi.fn((name) =>
        name === 'Applications' ? applicationsCollection : collection
      )
    }

    generateNextId.mockReturnValue('8727-0001')
    findCertified.mockReturnValue('England')
    findLastCertifiedDate.mockReturnValue('2024-01-01')
    getFullAddress.mockReturnValue('1 Test Street')
  })

  describe('createFuel', () => {
    test('creates fuel successfully', async () => {
      collection.insertOne.mockResolvedValue({
        acknowledged: true,
        insertedId: 'mongo-id'
      })

      const result = await createFuel(
        db,
        { brandName: 'Premium Fuel' },
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(result._id).toBe('mongo-id')
      expect(result.data.id).toBe('8727-0001')
      expect(mockLogger.info).toHaveBeenCalled()
    })

    test('uses supplied fuelId', async () => {
      collection.insertOne.mockResolvedValue({
        acknowledged: true,
        insertedId: 'mongo-id'
      })

      const result = await createFuel(db, { id: 'FUEL-001' }, mockLogger)

      expect(result.data.id).toBe('FUEL-001')
      expect(generateNextId).not.toHaveBeenCalled()
    })

    test('throws when db missing', async () => {
      await expect(createFuel(null, {}, mockLogger)).rejects.toThrow(
        'db is required'
      )
    })

    test('throws when item missing', async () => {
      await expect(createFuel(db, null, mockLogger)).rejects.toThrow(
        'item is required'
      )
    })

    test('throws when logger missing', async () => {
      await expect(createFuel(db, {})).rejects.toThrow('logger is required')
    })

    test('throws when insert not acknowledged', async () => {
      collection.insertOne.mockResolvedValue({
        acknowledged: false
      })

      await expect(createFuel(db, {}, mockLogger)).rejects.toThrow(
        'Failed to insert fuel'
      )
    })

    test('handles database errors', async () => {
      collection.insertOne.mockRejectedValue(new Error('insert failed'))

      await expect(createFuel(db, {}, mockLogger)).rejects.toThrow(
        'insert failed'
      )

      expect(mockLogger.error).toHaveBeenCalled()
    })

    test('persists generated fuel id to database', async () => {
      collection.insertOne.mockResolvedValue({
        acknowledged: true,
        insertedId: 'mongo-id'
      })

      await createFuel(db, { brandName: 'Premium Fuel' }, mockLogger)

      expect(collection.insertOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: '8727-0001'
        })
      )
    })
  })

  describe('getAllFuels', () => {
    test('returns fuel summaries', async () => {
      const cursor = {
        toArray: vi.fn().mockResolvedValue([
          {
            id: 'FUEL-001',
            brandName: 'Premium Fuel',
            companyName: 'Fuel Company',
            englandCertification: {},
            scotlandCertification: {},
            walesCertification: {},
            nIrelandCertification: {}
          }
        ])
      }

      collection.find.mockReturnValue(cursor)

      const result = await getAllFuels(db, mockLogger)

      expect(result.success).toBe(true)
      expect(result.data).toHaveLength(1)
      expect(result.data[0].name).toBe('Premium Fuel')
      expect(result.data[0].id).toBe('FUEL-001')
    })

    test('only returns fuels visible to the public', async () => {
      collection.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([])
      })

      await getAllFuels(db, mockLogger)

      expect(collection.find).toHaveBeenCalledWith({
        isVisibleToPublic: true
      })
    })

    test('throws when logger missing', async () => {
      await expect(getAllFuels(db)).rejects.toThrow('logger is required')
    })

    test('handles database errors', async () => {
      collection.find.mockImplementation(() => {
        throw new Error('query failed')
      })

      await expect(getAllFuels(db, mockLogger)).rejects.toThrow('query failed')

      expect(mockLogger.error).toHaveBeenCalled()
    })
  })

  describe('getAdminFuels', () => {
    test('returns paginated admin fuels with search, status filters, and complete application or legacy filtering', async () => {
      const projectMock = vi.fn().mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ id: 'APP-COMPLETE' }])
      })
      applicationsCollection.find.mockReturnValue({
        project: projectMock
      })

      const cursor = {
        sort: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        toArray: vi.fn().mockResolvedValue([
          {
            id: '2026-1',
            brandName: 'Oak Briquettes',
            fuelStatus: 'live'
          }
        ])
      }

      collection.find.mockReturnValue(cursor)
      collection.countDocuments.mockResolvedValue(25)

      const result = await getAdminFuels(
        db,
        {
          query: 'Oak',
          page: 2,
          limit: 10,
          statuses: ['live', 'pending']
        },
        mockLogger
      )

      expect(applicationsCollection.find).toHaveBeenCalledWith({
        status: 'complete'
      })
      expect(projectMock).toHaveBeenCalledWith({ id: 1, _id: 0 })
      expect(collection.find).toHaveBeenCalledWith(
        expect.objectContaining({
          $or: [
            { applicationId: { $in: ['APP-COMPLETE'] } },
            { isLegacyRecord: true }
          ],
          $and: [{ $or: expect.any(Array) }],
          fuelStatus: { $in: [expect.any(RegExp), expect.any(RegExp)] }
        })
      )
      expect(cursor.skip).toHaveBeenCalledWith(10)
      expect(cursor.limit).toHaveBeenCalledWith(10)
      expect(result).toEqual({
        success: true,
        data: [
          {
            id: '2026-1',
            brandName: 'Oak Briquettes',
            status: 'live'
          }
        ],
        pagination: {
          page: 2,
          limit: 10,
          total: 25,
          totalPages: 3
        }
      })
    })

    test('handles database errors', async () => {
      collection.find.mockImplementation(() => {
        throw new Error('admin query failed')
      })

      await expect(getAdminFuels(db, {}, mockLogger)).rejects.toThrow(
        'admin query failed'
      )
      expect(mockLogger.error).toHaveBeenCalled()
    })
  })

  describe('getFuelById', () => {
    test('returns mapped fuel detail', async () => {
      collection.findOne.mockResolvedValue({
        id: 'FUEL-001',
        brandName: 'Premium Fuel',
        companyName: 'Fuel Company',
        englandCertification: {
          lastCertifiedAt: '2024-01-01'
        },
        scotlandCertification: {
          lastCertifiedAt: '2024-01-01'
        },
        walesCertification: {
          lastCertifiedAt: '2024-01-01'
        },
        nIrelandCertification: {
          lastCertifiedAt: '2024-01-01'
        }
      })

      const result = await getFuelById(db, 'FUEL-001', mockLogger)

      expect(result.success).toBe(true)
      expect(result.data.authorisedIn).toBe('England')
      expect(result.data.lastUpdatedDate).toBe('2024-01-01')
      expect(result.data.fullAddress).toBe('1 Test Street')
    })

    test('returns not found', async () => {
      collection.findOne.mockResolvedValue(null)

      const result = await getFuelById(db, 'missing', mockLogger)

      expect(result.notFound).toBe(true)
    })

    test('handles errors', async () => {
      collection.findOne.mockRejectedValue(new Error('lookup failed'))

      await expect(getFuelById(db, 'FUEL-001', mockLogger)).rejects.toThrow(
        'lookup failed'
      )
    })
  })

  describe('updateFuel', () => {
    test('updates fuel successfully', async () => {
      collection.updateOne.mockResolvedValue({
        matchedCount: 1
      })

      collection.findOne.mockResolvedValue({
        id: 'FUEL-001',
        brandName: 'Updated Fuel'
      })

      const result = await updateFuel(
        db,
        'FUEL-001',
        { brandName: 'Updated Fuel' },
        mockLogger
      )

      expect(result.updated.brandName).toBe('Updated Fuel')
    })

    test.each([
      ['Brand Two', true],
      ['   ', false],
      [null, false]
    ])(
      'derives hasAdditionalBrandNames from additionalBrandNames %j',
      async (value, expected) => {
        collection.updateOne.mockResolvedValue({ matchedCount: 1 })
        collection.findOne.mockResolvedValue({ id: 'FUEL-001' })

        await updateFuel(
          db,
          'FUEL-001',
          { additionalBrandNames: value },
          mockLogger
        )

        expect(collection.updateOne).toHaveBeenCalledWith(
          { id: 'FUEL-001' },
          {
            $set: expect.objectContaining({
              additionalBrandNames: value,
              hasAdditionalBrandNames: expected
            })
          }
        )
      }
    )

    test('does not set hasAdditionalBrandNames when additionalBrandNames is absent', async () => {
      collection.updateOne.mockResolvedValue({ matchedCount: 1 })
      collection.findOne.mockResolvedValue({ id: 'FUEL-001' })

      await updateFuel(db, 'FUEL-001', { brandName: 'X' }, mockLogger)

      const { $set } = collection.updateOne.mock.calls[0][1]
      expect($set).not.toHaveProperty('hasAdditionalBrandNames')
    })

    test('turns stored nulls into objects before the dotted update, for object values only', async () => {
      collection.updateOne.mockResolvedValue({ matchedCount: 1 })
      collection.findOne.mockResolvedValue({ id: 'FUEL-001' })

      await updateFuel(
        db,
        'FUEL-001',
        {
          fuelDescription: { text: 'x' },
          technicalReview: { status: 'new' },
          brandName: 'Plain',
          tags: ['a']
        },
        mockLogger
      )

      expect(collection.updateOne.mock.calls.map((call) => call[0])).toEqual([
        { id: 'FUEL-001', fuelDescription: null },
        { id: 'FUEL-001', technicalReview: null },
        { id: 'FUEL-001' }
      ])
      expect(collection.updateOne.mock.calls[0][1]).toEqual({
        $set: { fuelDescription: {} }
      })
      expect(collection.updateOne.mock.calls[1][1]).toEqual({
        $set: { technicalReview: {} }
      })
      expect(collection.updateOne.mock.calls[2][1].$set).toEqual(
        expect.objectContaining({
          'fuelDescription.text': 'x',
          'technicalReview.status': 'new',
          brandName: 'Plain',
          tags: ['a']
        })
      )
    })

    test('returns notFound when no match', async () => {
      collection.updateOne.mockResolvedValue({
        matchedCount: 0
      })

      const result = await updateFuel(db, 'FUEL-001', {}, mockLogger)

      expect(result).toEqual({
        success: false,
        message: 'Fuel not found',
        notFound: true
      })
    })

    test('handles update errors', async () => {
      collection.updateOne.mockRejectedValue(new Error('update failed'))

      await expect(updateFuel(db, 'FUEL-001', {}, mockLogger)).rejects.toThrow(
        'update failed'
      )
    })
  })

  describe('deleteFuel', () => {
    test('deletes fuel', async () => {
      collection.deleteOne.mockResolvedValue({
        deletedCount: 1
      })

      const result = await deleteFuel(db, 'FUEL-001', mockLogger)

      expect(result.deleted).toBe(true)
    })

    test('returns notFound', async () => {
      collection.deleteOne.mockResolvedValue({
        deletedCount: 0
      })

      const result = await deleteFuel(db, 'FUEL-001', mockLogger)

      expect(result).toEqual({
        success: false,
        message: 'Fuel not found',
        notFound: true
      })
    })

    test('handles delete errors', async () => {
      collection.deleteOne.mockRejectedValue(new Error('delete failed'))

      await expect(deleteFuel(db, 'FUEL-001', mockLogger)).rejects.toThrow(
        'delete failed'
      )
    })
  })

  describe('getAdminFuelById', () => {
    const certified = (firstCertifiedAt) => ({
      status: 'certified',
      firstCertifiedAt,
      lastCertifiedAt: '2026-03-01'
    })

    beforeEach(() => {
      mockLogger.warn = vi.fn()
    })

    test('returns the normalised admin fields for a live Manufacture fuel', async () => {
      findCertified.mockReturnValueOnce(['England', 'Wales'])
      collection.findOne.mockResolvedValue({
        id: '7756-0001',
        brandName: 'Cosytherm Briquettes',
        applicationId: '1234-0307',
        supplierType: 'Manufacture',
        isVisibleToPublic: true,
        fuelStatus: 'live',
        technicalReview: { status: 'accepted' },
        englandCertification: certified('2025-05-10'),
        scotlandCertification: { status: 'uncertified' },
        walesCertification: certified('2025-05-25'),
        nIrelandCertification: { status: 'awaiting_decision' }
      })

      const result = await getAdminFuelById(db, '7756-0001', mockLogger)

      expect(db.collection).toHaveBeenCalledWith('Fuels')
      expect(result).toEqual({
        success: true,
        data: {
          id: '7756-0001',
          name: 'Cosytherm Briquettes',
          applicationId: '1234-0307',
          supplierType: 'Manufacture',
          status: 'live',
          certifications: {
            england: expect.objectContaining({
              status: 'certified',
              firstCertifiedAt: '2025-05-10'
            }),
            scotland: expect.objectContaining({
              status: 'uncertified',
              firstCertifiedAt: null
            }),
            wales: expect.objectContaining({
              status: 'certified',
              firstCertifiedAt: '2025-05-25'
            }),
            northernIreland: expect.objectContaining({
              status: 'awaiting_decision',
              firstCertifiedAt: null
            })
          },
          canTogglePublicVisibility: true,
          isVisibleToPublic: true,
          isLegacyRecord: false,
          legacy: { applicationId: null, comments: [] },
          technicalReview: { status: 'accepted' },
          hasTestResults: false,
          testResults: null,
          additionalBrandNames: [],
          originalFuel: {
            manufacturer: null,
            name: null,
            isChangedOrMixed: null,
            changes: null
          },
          fuelDescription: {
            appearance: null,
            weight: null,
            composition: null,
            sulphurContent: null
          },
          manufacturingProcess: null,
          hasQualityControlSystem: null
        }
      })
      expect(mockLogger.warn).not.toHaveBeenCalled()
    })

    test('defaults missing fields and logs a missing status', async () => {
      findCertified.mockReturnValueOnce([])
      collection.findOne.mockResolvedValue({
        id: 'FUEL-2'
      })

      const { data } = await getAdminFuelById(db, 'FUEL-2', mockLogger)

      expect(data).toMatchObject({
        name: '',
        applicationId: null,
        supplierType: null,
        status: undefined,
        canTogglePublicVisibility: false,
        isVisibleToPublic: true,
        isLegacyRecord: false,
        technicalReview: null
      })
      expect(data.certifications.england).toMatchObject({
        status: 'awaiting_decision',
        firstCertifiedAt: null
      })
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('FUEL-2')
      )
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('FUEL-2')
      )
    })

    test('returns the technical review and test result presence for a rejected fuel', async () => {
      findCertified.mockReturnValueOnce([])
      collection.findOne.mockResolvedValue({
        id: 'FUEL-4',
        fuelStatus: 'rejected',
        testResults: { smokeEmission: 1.2, sulphurContent: null },
        technicalReview: {
          status: 'rejected',
          reviewedAt: '2026-01-10T00:00:00.000Z',
          reviewedBy: { name: 'Calvin May' }
        }
      })

      const { data } = await getAdminFuelById(db, 'FUEL-4', mockLogger)

      expect(data).toMatchObject({
        status: 'rejected',
        technicalReview: {
          reviewedAt: '2026-01-10T00:00:00.000Z',
          reviewedBy: { name: 'Calvin May' }
        },
        hasTestResults: true,
        testResults: { smokeEmission: 1.2, sulphurContent: null }
      })
    })

    test.each([['some text'], [['a']], [5]])(
      'treats non-object testResults %j as not entered',
      async (testResults) => {
        findCertified.mockReturnValueOnce([])
        collection.findOne.mockResolvedValue({
          id: 'FUEL-5',
          fuelStatus: 'rejected',
          testResults
        })

        const { data } = await getAdminFuelById(db, 'FUEL-5', mockLogger)

        expect(data.hasTestResults).toBe(false)
      }
    )

    test('returns the legacy application id and comments for a legacy fuel', async () => {
      findCertified.mockReturnValueOnce([])
      collection.findOne.mockResolvedValue({
        id: 'FUEL-6',
        applicationId: '1234-0001',
        isLegacyRecord: true,
        fuelStatus: 'live',
        legacy: { applicationId: 'CAA-EA-00000799', comments: ['Imported'] }
      })

      const { data } = await getAdminFuelById(db, 'FUEL-6', mockLogger)

      expect(data).toMatchObject({
        applicationId: '1234-0001',
        isLegacyRecord: true,
        legacy: {
          applicationId: 'CAA-EA-00000799',
          comments: ['Imported']
        }
      })
    })

    test('returns empty legacy details when the legacy block is missing or empty', async () => {
      findCertified.mockReturnValue([])
      collection.findOne.mockResolvedValue({
        id: 'FUEL-7',
        isLegacyRecord: true,
        legacy: { comments: [] }
      })

      const { data } = await getAdminFuelById(db, 'FUEL-7', mockLogger)

      expect(data.applicationId).toBeNull()
      expect(data.legacy).toEqual({
        applicationId: null,
        comments: []
      })
    })

    test('returns the fuel details for a legacy fuel', async () => {
      findCertified.mockReturnValueOnce([])
      collection.findOne.mockResolvedValue({
        id: 'FUEL-8',
        brandName: 'Welsh Globrite',
        isLegacyRecord: true,
        fuelStatus: 'live',
        fuelDescription: { appearance: 'Pillow-shaped briquettes' },
        manufacturingProcess: 'Roll-pressing',
        legacy: { comments: [] }
      })

      const { data } = await getAdminFuelById(db, 'FUEL-8', mockLogger)

      expect(data.fuelDescription).toEqual({
        appearance: 'Pillow-shaped briquettes',
        weight: null,
        composition: null,
        sulphurContent: null
      })
      expect(data.manufacturingProcess).toBe('Roll-pressing')
    })

    test('returns rebrander details and splits additional brand names', async () => {
      findCertified.mockReturnValueOnce([])
      collection.findOne.mockResolvedValue({
        id: 'FUEL-9',
        supplierType: 'Rebrand',
        fuelStatus: 'pending',
        additionalBrandNames: 'Cosytherm fuel, Cosytherm smoke-free ,',
        hasQualityControlSystem: false,
        originalFuel: {
          manufacturer: 'Fuels LTD',
          name: 'FireFuel',
          isChangedOrMixed: true,
          changes: 'Turned into hearts'
        }
      })

      const { data } = await getAdminFuelById(db, 'FUEL-9', mockLogger)

      expect(data.additionalBrandNames).toEqual([
        'Cosytherm fuel',
        'Cosytherm smoke-free'
      ])
      expect(data.originalFuel).toEqual({
        manufacturer: 'Fuels LTD',
        name: 'FireFuel',
        isChangedOrMixed: true,
        changes: 'Turned into hearts'
      })
      expect(data.hasQualityControlSystem).toBe(false)
    })

    test('reports a hidden fuel as not visible', async () => {
      findCertified.mockReturnValueOnce(['England'])
      collection.findOne.mockResolvedValue({
        id: 'FUEL-3',
        fuelStatus: 'hidden',
        isVisibleToPublic: false
      })

      const { data } = await getAdminFuelById(db, 'FUEL-3', mockLogger)

      expect(data.status).toBe('hidden')
      expect(data.isVisibleToPublic).toBe(false)
      expect(data.canTogglePublicVisibility).toBe(true)
    })

    test('returns not found', async () => {
      collection.findOne.mockResolvedValue(null)

      const result = await getAdminFuelById(db, 'missing', mockLogger)

      expect(result).toEqual({
        success: false,
        message: 'Fuel not found',
        notFound: true
      })
    })

    test('logs and rethrows database errors', async () => {
      collection.findOne.mockRejectedValue(new Error('db down'))

      await expect(getAdminFuelById(db, 'FUEL-1', mockLogger)).rejects.toThrow(
        'db down'
      )
      expect(mockLogger.error).toHaveBeenCalled()
    })

    test('requires a logger', async () => {
      await expect(getAdminFuelById(db, 'FUEL-1')).rejects.toThrow(
        'logger is required'
      )
    })
  })

  describe('logger validation', () => {
    test.each([
      () => getAdminFuels(db),
      () => getFuelById(db, '1'),
      () => updateFuel(db, '1', {}),
      () => deleteFuel(db, '1')
    ])('throws when logger missing', async (fn) => {
      await expect(fn()).rejects.toThrow('logger is required')
    })
  })
})
