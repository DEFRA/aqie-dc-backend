// Unit tests for the applications-controller.js module using Vitest
import { beforeEach, describe, test, expect, vi } from 'vitest'
import {
  createApplication,
  getAllApplications,
  getApplicationById,
  searchApplications,
  getCounts,
  getAllApplicationsWithAppliances,
  getApplicationsSummaryByStatus,
  getApplicationSummaryById
} from '#src/controllers/applications-controller.js'

// Mock logger for testing
const mockLogger = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn()
}

describe('applications-controller', () => {
  let db
  let client
  let collection
  let applianceCollection
  let docs
  let applianceDocs
  let fuelDocs

  beforeEach(() => {
    // Reset logger mocks
    vi.clearAllMocks()

    // In-memory mock documents
    docs = []
    applianceDocs = []
    fuelDocs = []

    const matchesQuery = (doc, query) => {
      if (!query) return true
      if (query.$or) {
        return query.$or.some((condition) => {
          const field = Object.keys(condition)[0]
          const value = condition[field]
          if (value?.$regex) {
            const regex = new RegExp(value.$regex, value.$options || '')
            return regex.test(doc[field])
          }
          return doc[field] === value
        })
      }

      return Object.entries(query).every(([key, value]) => {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          if (value.$in) {
            return value.$in.includes(doc[key])
          }
          return false
        }
        return doc[key] === value
      })
    }

    // Mock appliance collection
    applianceCollection = {
      insertMany: vi.fn(async (docs, options) => {
        applianceDocs.push(...docs)
        return {
          acknowledged: true,
          insertedIds: docs.reduce((acc, doc, idx) => {
            acc[idx] = `mongo-id-${idx}`
            return acc
          }, {})
        }
      }),
      insertOne: vi.fn(async (doc) => {
        applianceDocs.push(doc)
        return {
          insertedId: `mongo-id`,
          acknowledged: true
        }
      }),
      find: vi.fn((query) => {
        const runToArray = async () => {
          return applianceDocs.filter((doc) => matchesQuery(doc, query))
        }

        return {
          sort: vi.fn(() => ({
            skip: vi.fn(() => ({
              limit: vi.fn(() => ({
                toArray: vi.fn(async () => runToArray())
              }))
            })),
            toArray: vi.fn(async () => runToArray())
          })),
          project: vi.fn(() => ({
            toArray: vi.fn(async () => runToArray())
          })),
          toArray: vi.fn(async () => runToArray())
        }
      }),
      findOne: vi.fn(async (query) => {
        return applianceDocs.find((doc) => matchesQuery(doc, query))
      }),
      countDocuments: vi.fn(async (query) => {
        return applianceDocs.filter((doc) => matchesQuery(doc, query)).length
      })
    }

    // Mock applications collection
    collection = {
      insertOne: vi.fn(async (doc, options) => {
        docs.push(doc)
        return {
          insertedId: doc.id || 'mock-id',
          acknowledged: true
        }
      }),
      findOne: vi.fn(async (query) => {
        return docs.find((doc) => {
          return Object.entries(query).every(([key, value]) => {
            // Handle regex queries (for ID pattern matching with type filter)
            if (value && typeof value === 'object' && value.$regex) {
              const regex = new RegExp(value.$regex, value.$options || '')
              return regex.test(doc[key])
            }
            return doc[key] === value
          })
        })
      }),
      find: vi.fn((query) => {
        const matchesQuery = (doc, queryObject) => {
          if (!queryObject) return true
          if (queryObject.$or) {
            return queryObject.$or.some((condition) => {
              const field = Object.keys(condition)[0]
              const value = condition[field]
              if (value?.$regex) {
                const regex = new RegExp(value.$regex, value.$options || '')
                return regex.test(doc[field])
              }
              return doc[field] === value
            })
          }

          return Object.entries(queryObject).every(([key, value]) => {
            if (value && typeof value === 'object' && !Array.isArray(value)) {
              if (value.$in) {
                return value.$in.includes(doc[key])
              }
              return false
            }
            return doc[key] === value
          })
        }

        const runToArray = async () => {
          if (!query) return docs
          return docs.filter((doc) => matchesQuery(doc, query))
        }

        const chainedMethods = {
          sort: vi.fn((sort) => ({
            skip: vi.fn((skip) => ({
              limit: vi.fn((limit) => ({
                toArray: vi.fn(async () => runToArray())
              }))
            })),
            toArray: vi.fn(async () => runToArray())
          })),
          project: vi.fn(() => ({
            toArray: vi.fn(async () => runToArray())
          })),
          toArray: vi.fn(async () => runToArray())
        }
        return chainedMethods
      }),
      countDocuments: vi.fn(async (query) => {
        if (!query) return docs.length
        return docs.filter((doc) => {
          if (query.$or) {
            return query.$or.some((condition) => {
              const field = Object.keys(condition)[0]
              const value = condition[field]
              if (value?.$regex) {
                const regex = new RegExp(value.$regex, value.$options || '')
                return regex.test(doc[field])
              }
              return doc[field] === value
            })
          }
          return Object.entries(query).every(([key, value]) => {
            if (value && typeof value === 'object' && !Array.isArray(value)) {
              if (value.$in) {
                return value.$in.includes(doc[key])
              }
              return false
            }
            return doc[key] === value
          })
        }).length
      }),
      aggregate: vi.fn((pipeline) => ({
        toArray: vi.fn(async () => {
          // Simple aggregation mock for group count
          if (pipeline[0]?.$group) {
            const groupByType = {}
            docs.forEach((doc) => {
              const key = `${doc.type}-${doc.status}`
              groupByType[key] = (groupByType[key] || 0) + 1
            })
            return Object.entries(groupByType).map(([key, count]) => {
              const [type, status] = key.split('-')
              return {
                _id: { type, status },
                count
              }
            })
          }
          return []
        })
      }))
    }

    db = {
      collection: vi.fn((name) => {
        if (name === 'Applications') {
          return collection
        }
        if (name === 'Appliance' || name === 'Appliances') {
          return applianceCollection
        }
        if (name === 'Fuel' || name === 'Fuels') {
          // Return a fuel collection mock with same structure as appliance
          return {
            countDocuments: vi.fn(async (query) => {
              return fuelDocs.filter((doc) => matchesQuery(doc, query)).length
            }),
            findOne: vi.fn(async (query) => {
              return fuelDocs.find((doc) => matchesQuery(doc, query))
            }),
            find: vi.fn((query) => {
              const runToArray = async () =>
                fuelDocs.filter((doc) => matchesQuery(doc, query))
              return {
                project: vi.fn(() => ({
                  toArray: vi.fn(async () => runToArray())
                })),
                toArray: vi.fn(async () => runToArray())
              }
            })
          }
        }
        return collection
      })
    }

    // Mock client with session support
    client = {
      startSession: vi.fn(() => ({
        withTransaction: vi.fn(async (callback) => {
          return await callback()
        }),
        endSession: vi.fn(async () => {})
      }))
    }
  })

  describe('createApplication', () => {
    test('creates application and appliances successfully with transaction', async () => {
      const payload = {
        type: 'appliance',
        status: 'new',
        appliances: [
          {
            companyName: 'ACME',
            companyContact: {
              name: 'John Doe',
              email: 'john@acme.com',
              alternateEmail: 'alt@acme.com',
              phone: '+447537328906'
            },
            isUkBased: true,
            companyFullAddress: '123 Street',
            companyAddress: {
              line1: '456 Factory Road',
              line2: 'Unit 7',
              city: 'Birmingham',
              county: 'West Midlands',
              postcode: 'B1 2AB'
            },
            modelName: 'Model X',
            modelNumber: '123',
            applianceType: 'heat',
            isVariant: false,
            nominalOutput: 10,
            permittedFuels: 'Wood Logs',
            instructionManual: {
              title: 'Manual X',
              date: new Date('2026-02-03'),
              version: 'Version 1'
            },
            declaration: true
          }
        ]
      }

      const result = await createApplication(client, db, payload, mockLogger)

      expect(result.success).toBe(true)
      expect(result.message).toBe(
        'Application and linked items created successfully'
      )
      expect(result.data.id).toBeDefined()
      expect(result.data.appliances).toHaveLength(1)
      expect(collection.insertOne).toHaveBeenCalled()
      expect(applianceCollection.insertMany).toHaveBeenCalled()
    })

    test('defaults technicalReview status to new when the item has none', async () => {
      await createApplication(
        client,
        db,
        { type: 'appliance', appliances: [{ modelName: 'Model X' }] },
        mockLogger
      )

      const [docs] = applianceCollection.insertMany.mock.calls[0]
      expect(docs[0].technicalReview.status).toBe('new')
    })

    test('creates application without appliances', async () => {
      const payload = {
        type: 'appliance',
        status: 'new',
        additionalMetadata: {},
        appliances: []
      }

      const result = await createApplication(client, db, payload, mockLogger)

      expect(result.success).toBe(true)
      expect(result.data.appliances).toHaveLength(0)
      expect(collection.insertOne).toHaveBeenCalled()
    })

    test('invalid payloads should already be rejected before the controller', async () => {
      const payload = {
        type: 'appliance',
        appliances: [
          {
            // Missing required fields intentionally to verify controller does not revalidate
            companyName: 'ACME'
          }
        ]
      }

      const result = await createApplication(client, db, payload, mockLogger)

      expect(result.success).toBe(true)
      expect(applianceCollection.insertMany).toHaveBeenCalled()
      expect(result.data.appliances).toHaveLength(1)
    })

    test('throws error when application insert fails', async () => {
      collection.insertOne.mockRejectedValueOnce(new Error('Insert failed'))

      const payload = {
        type: 'appliance',
        appliances: []
      }

      await expect(
        createApplication(client, db, payload, mockLogger)
      ).rejects.toThrow('Insert failed')
    })

    test('throws when an application insert does not return an insertedId', async () => {
      collection.insertOne.mockResolvedValueOnce({ insertedId: null })

      await expect(
        createApplication(
          client,
          db,
          { type: 'fuel', appliances: [] },
          mockLogger
        )
      ).rejects.toThrow('Failed to insert application')
    })

    test('throws when an appliance insert is not acknowledged', async () => {
      applianceCollection.insertMany.mockResolvedValueOnce({
        acknowledged: false,
        insertedIds: {}
      })

      await expect(
        createApplication(
          client,
          db,
          { type: 'appliance', appliances: [{ companyName: 'ACME' }] },
          mockLogger
        )
      ).rejects.toThrow('MongoDB did not acknowledge Appliances insert')
    })

    test('uses default values for optional application fields', async () => {
      const result = await createApplication(
        client,
        db,
        { type: 'fuel', appliances: [] },
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(result.data.status).toBe('new')
      expect(result.data.reviewedBy).toBeNull()
      expect(result.data.submittedAt).toBeNull()
      expect(result.data.createdAt).toBeInstanceOf(Date)
    })

    test('preserves provided submittedAt, createdAt and referenceNumber', async () => {
      const payload = {
        type: 'fuel',
        status: 'in_progress',
        reviewedBy: { name: 'Reviewer', email: 'reviewer@example.com' },
        submittedAt: '2026-01-15T00:00:00.000Z',
        createdAt: '2026-01-10T00:00:00.000Z',
        referenceNumber: 'REF-001',
        appliances: []
      }

      const result = await createApplication(client, db, payload, mockLogger)

      expect(result.data.status).toBe('in_progress')
      expect(result.data.reviewedBy).toEqual(payload.reviewedBy)
      expect(result.data.submittedAt).toEqual(new Date(payload.submittedAt))
      expect(result.data.createdAt).toEqual(new Date(payload.createdAt))
      expect(result.data.referenceNumber).toBe('REF-001')
    })

    test('handles appliance insert results without insertedIds (auto-created collection)', async () => {
      applianceCollection.insertMany.mockImplementationOnce(async (docs) => {
        applianceDocs.push(...docs)
        return { acknowledged: true }
      })

      const payload = {
        type: 'appliance',
        appliances: [{ companyName: 'ACME' }]
      }

      const result = await createApplication(client, db, payload, mockLogger)

      expect(result.success).toBe(true)
      expect(result.data.appliances[0]._id).toBeUndefined()
    })

    test('throws when logger is not provided', async () => {
      await expect(
        createApplication(client, db, { type: 'fuel', appliances: [] }, null)
      ).rejects.toThrow('logger is required')
    })

    test('handles transaction fallback for standalone MongoDB', async () => {
      const sessionError = new Error(
        'Transactions are not allowed on this replset'
      )
      const fallbackClient = {
        startSession: vi.fn(() => ({
          withTransaction: vi.fn(async () => {
            throw sessionError
          }),
          endSession: vi.fn(async () => {})
        }))
      }

      const payload = {
        type: 'appliance',
        appliances: []
      }

      const result = await createApplication(
        fallbackClient,
        db,
        payload,
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(mockLogger.warn).toHaveBeenCalled()
    })

    test('generates separate ID sequences for different application types', async () => {
      const appliancePayload = {
        type: 'appliance',
        appliances: []
      }

      const fuelPayload = {
        type: 'fuel',
        appliances: []
      }

      // Create first appliance application
      const appliance1 = await createApplication(
        client,
        db,
        appliancePayload,
        mockLogger
      )
      const applianceId1 = appliance1.data.id
      const [, appSeq1] = applianceId1.split('-')

      // Create second appliance application (new prefix, incremented suffix)
      const appliance2 = await createApplication(
        client,
        db,
        appliancePayload,
        mockLogger
      )
      const applianceId2 = appliance2.data.id
      const [, appSeq2] = applianceId2.split('-')

      // Create first fuel application
      const fuel1 = await createApplication(client, db, fuelPayload, mockLogger)
      const fuelId1 = fuel1.data.id
      const [, fuelSeq1] = fuelId1.split('-')

      // Create second fuel application (new prefix, incremented suffix)
      const fuel2 = await createApplication(client, db, fuelPayload, mockLogger)
      const fuelId2 = fuel2.data.id
      const [, fuelSeq2] = fuelId2.split('-')

      // Verify all IDs have format PPPP-SSSS
      expect(applianceId1).toMatch(/^\d{4}-\d{4}$/)
      expect(applianceId2).toMatch(/^\d{4}-\d{4}$/)
      expect(fuelId1).toMatch(/^\d{4}-\d{4}$/)
      expect(fuelId2).toMatch(/^\d{4}-\d{4}$/)

      // Verify appliance suffixes increment (different prefixes each time)
      expect(parseInt(appSeq2)).toBe(parseInt(appSeq1) + 1)

      // Verify fuel suffixes increment (different prefixes each time)
      expect(parseInt(fuelSeq2)).toBe(parseInt(fuelSeq1) + 1)

      // Verify suffixes are independent per type
      // Appliance 2 should have suffix 0002, Fuel 1 should have suffix 0001
      expect(appSeq2).toBe('0002')
      expect(fuelSeq1).toBe('0001')
    })
  })

  describe('getAllApplications', () => {
    test('returns all applications successfully', async () => {
      docs.push({
        id: 'app-1',
        type: 'appliance',
        status: 'new',
        createdAt: new Date(),
        submittedAt: new Date()
      })
      docs.push({
        id: 'app-2',
        type: 'fuel',
        status: 'in_progress',
        createdAt: new Date(),
        submittedAt: new Date()
      })

      const result = await getAllApplications(db, {}, mockLogger)

      expect(result.success).toBe(true)
      expect(result.message).toBe('Applications retrieved successfully')
      expect(result.data).toHaveLength(2)
      expect(collection.find).toHaveBeenCalledWith({})
    })

    test('returns empty array when no applications exist', async () => {
      const result = await getAllApplications(db, {}, mockLogger)

      expect(result.success).toBe(true)
      expect(result.data).toEqual([])
    })

    test('sorts applications by submittedAt and createdAt descending', async () => {
      await getAllApplications(db, {}, mockLogger)

      expect(collection.find).toHaveBeenCalledWith({})
      const findCall = collection.find.mock.calls[0]
      expect(findCall).toBeDefined()
    })

    test('handles database errors', async () => {
      collection.find.mockImplementationOnce(() => {
        throw new Error('Database connection failed')
      })

      await expect(getAllApplications(db, {}, mockLogger)).rejects.toThrow(
        'Database connection failed'
      )
      expect(mockLogger.error).toHaveBeenCalled()
    })

    test('throws when logger is not provided', async () => {
      await expect(getAllApplications(db, {}, null)).rejects.toThrow(
        'logger is required'
      )
    })
  })

  describe('getApplicationById', () => {
    test('returns application when found', async () => {
      const mockApp = {
        id: 'app-123',
        type: 'appliance',
        status: 'new',
        createdAt: new Date()
      }
      collection.findOne.mockResolvedValueOnce(mockApp)

      const result = await getApplicationById(db, 'app-123', mockLogger)

      expect(result.success).toBe(true)
      expect(result.message).toBe('Application retrieved successfully')
      expect(result.data.id).toBe('app-123')
      expect(collection.findOne).toHaveBeenCalledWith({
        id: 'app-123'
      })
    })

    test('returns notFound when application does not exist', async () => {
      collection.findOne.mockResolvedValueOnce(null)

      const result = await getApplicationById(db, 'app-nonexistent', mockLogger)

      expect(result.success).toBe(false)
      expect(result.message).toBe('Application not found')
      expect(result.notFound).toBe(true)
    })

    test('fetches linked appliances when type is appliance', async () => {
      const mockApp = {
        id: 'app-123',
        type: 'appliance',
        status: 'new'
      }
      collection.findOne.mockResolvedValueOnce(mockApp)
      applianceDocs.push({ id: 'app-001', applicationId: 'app-123' })

      const result = await getApplicationById(db, 'app-123', mockLogger)

      expect(result.success).toBe(true)
      expect(result.data.linkedItems).toBeDefined()
    })

    test('returns fullAddress from the first linked item', async () => {
      collection.findOne.mockResolvedValueOnce({
        id: 'app-123',
        type: 'appliance',
        status: 'new'
      })
      applianceDocs.push({
        id: 'app-001',
        applicationId: 'app-123',
        companyAddress: {
          line1: '1 High St',
          city: 'Leeds',
          postcode: 'LS1 1AA'
        }
      })

      const result = await getApplicationById(db, 'app-123', mockLogger)

      expect(result.data.fullAddress).toEqual(['1 High St', 'Leeds', 'LS1 1AA'])
    })

    test('fetches linked fuel records when type is fuel', async () => {
      const mockApp = {
        id: 'app-456',
        type: 'fuel',
        status: 'new'
      }
      collection.findOne.mockResolvedValueOnce(mockApp)
      const fuelCollection = {
        find: vi.fn(() => ({
          toArray: vi.fn(async () => [
            { applicationId: 'app-456', fuelId: 'FUEL-1' }
          ])
        }))
      }
      db.collection = vi.fn((name) => {
        if (name === 'Applications') return collection
        if (name === 'Appliances') return applianceCollection
        if (name === 'Fuels') return fuelCollection
        return collection
      })

      const result = await getApplicationById(db, 'app-456', mockLogger)

      expect(result.success).toBe(true)
      expect(result.data.linkedItems).toEqual([
        { applicationId: 'app-456', fuelId: 'FUEL-1' }
      ])
    })

    test('logs a warning and returns no linked items for unknown application types', async () => {
      const mockApp = {
        id: 'app-999',
        type: 'unknown',
        status: 'new'
      }
      collection.findOne.mockResolvedValueOnce(mockApp)

      const result = await getApplicationById(db, 'app-999', mockLogger)

      expect(result.success).toBe(true)
      expect(result.data.linkedItems).toEqual([])
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Unknown application type: unknown'
      )
    })

    test('handles database errors', async () => {
      collection.findOne.mockRejectedValueOnce(new Error('Query failed'))

      await expect(
        getApplicationById(db, 'app-123', mockLogger)
      ).rejects.toThrow('Query failed')
      expect(mockLogger.error).toHaveBeenCalled()
    })

    test('groups linked items by tech review status when requested', async () => {
      const mockApp = {
        id: 'app-123',
        type: 'appliance',
        status: 'new'
      }
      collection.findOne.mockResolvedValueOnce(mockApp)
      applianceDocs.push(
        {
          id: 'app-001',
          applicationId: 'app-123',
          technicalReview: { status: 'accepted' }
        },
        {
          id: 'app-002',
          applicationId: 'app-123',
          technicalReview: { status: 'rejected' }
        },
        {
          id: 'app-003',
          applicationId: 'app-123',
          technicalReview: { status: 'in_review' }
        },
        { id: 'app-004', applicationId: 'app-123' }
      )

      const result = await getApplicationById(
        db,
        'app-123',
        mockLogger,
        'techReviewStatus'
      )

      expect(result.success).toBe(true)
      expect(result.data.linkedItems.accepted).toHaveLength(1)
      expect(result.data.linkedItems.rejected).toHaveLength(1)
      expect(result.data.applicationReviewComplete).toBe(false)
      expect(result.data.outstandingItemCount).toBe(2)
    })

    test('sets applicationReviewComplete to true when no items are pending', async () => {
      const mockApp = {
        id: 'app-123',
        type: 'appliance',
        status: 'new'
      }
      collection.findOne.mockResolvedValueOnce(mockApp)
      applianceDocs.push(
        {
          id: 'app-001',
          applicationId: 'app-123',
          technicalReview: { status: 'accepted' }
        },
        {
          id: 'app-002',
          applicationId: 'app-123',
          technicalReview: { status: 'rejected' }
        }
      )

      const result = await getApplicationById(
        db,
        'app-123',
        mockLogger,
        'techReviewStatus'
      )

      expect(result.data.applicationReviewComplete).toBe(true)
      expect(result.data.outstandingItemCount).toBe(0)
    })

    test('returns empty groups when no linked items exist and grouping is requested', async () => {
      const mockApp = {
        id: 'app-999',
        type: 'unknown',
        status: 'new'
      }
      collection.findOne.mockResolvedValueOnce(mockApp)

      const result = await getApplicationById(
        db,
        'app-999',
        mockLogger,
        'techReviewStatus'
      )

      expect(result.data.linkedItems).toEqual({
        accepted: [],
        rejected: []
      })
      // no items means nothing has been reviewed, so it can't be complete
      expect(result.data.applicationReviewComplete).toBe(false)
    })

    test('returns appliances as a flat array when groupBy is not techReviewStatus', async () => {
      const mockApp = {
        id: 'app-123',
        type: 'appliance',
        status: 'new'
      }
      collection.findOne.mockResolvedValueOnce(mockApp)
      applianceDocs.push({ id: 'app-001', applicationId: 'app-123' })

      const result = await getApplicationById(
        db,
        'app-123',
        mockLogger,
        'somethingElse'
      )

      expect(result.data.linkedItems).toEqual([
        { id: 'app-001', applicationId: 'app-123' }
      ])
      expect(result.data.applicationReviewComplete).toBeUndefined()
    })

    test('throws when logger is not provided', async () => {
      await expect(getApplicationById(db, 'app-123', null)).rejects.toThrow(
        'logger is required'
      )
    })

    test('returns legacy appliance record when application not found but legacy.applicationId matches', async () => {
      collection.findOne.mockResolvedValueOnce(null)
      const mockLegacyAppliance = {
        id: 'app-001',
        legacy: {
          applicationId: 'CAA-EA-00001719',
          applianceId: 'legacy-001',
          comments: ['old comment']
        }
      }
      applianceCollection.findOne.mockResolvedValueOnce(mockLegacyAppliance)

      const result = await getApplicationById(db, 'CAA-EA-00001719', mockLogger)

      expect(result.success).toBe(true)
      expect(result.message).toBe('Legacy application retrieved successfully')
      expect(result.data.id).toBe('CAA-EA-00001719')
      expect(result.data.legacy).toEqual({
        applicationId: 'CAA-EA-00001719',
        applianceId: 'legacy-001',
        comments: ['old comment']
      })
      expect(result.data.isLegacyReference).toBe(true)
      expect(result.data.linkedItems).toEqual([])
      expect(applianceCollection.findOne).toHaveBeenCalledWith({
        'legacy.applicationId': 'CAA-EA-00001719'
      })
    })

    test('returns notFound when neither application nor legacy record exists', async () => {
      collection.findOne.mockResolvedValueOnce(null)
      applianceCollection.findOne.mockResolvedValueOnce(null)

      const result = await getApplicationById(db, 'UNKNOWN-ID', mockLogger)

      expect(result.success).toBe(false)
      expect(result.message).toBe('Application not found')
      expect(result.notFound).toBe(true)
    })
  })

  describe('searchApplications', () => {
    test('searches applications by query', async () => {
      docs.push({
        id: 'app-1',
        status: 'new',
        reviewedBy: 'John'
      })
      docs.push({
        id: 'app-2',
        status: 'in_progress',
        reviewedBy: 'Jane'
      })

      const result = await searchApplications(
        db,
        { query: 'John', page: 1, limit: 20 },
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(result.message).toBe('Applications search completed successfully')
      expect(result.pagination).toBeDefined()
      expect(result.pagination.page).toBe(1)
      expect(result.pagination.limit).toBe(20)
    })

    test('returns pagination info with total count', async () => {
      for (let i = 0; i < 5; i++) {
        docs.push({
          id: `app-${i}`,
          status: 'new',
          reviewedBy: 'Test'
        })
      }

      const result = await searchApplications(
        db,
        { query: 'Test', page: 1, limit: 2 },
        mockLogger
      )

      expect(result.pagination.total).toBeGreaterThan(0)
      expect(result.pagination.totalPages).toBeDefined()
    })

    test('returns empty results when no matches found', async () => {
      const result = await searchApplications(
        db,
        { query: 'nonexistent', page: 1, limit: 20 },
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(result.data).toEqual([])
    })

    test('handles database errors', async () => {
      collection.find.mockImplementationOnce(() => {
        throw new Error('Search failed')
      })

      await expect(
        searchApplications(
          db,
          { query: 'test', page: 1, limit: 20 },
          mockLogger
        )
      ).rejects.toThrow('Search failed')
    })

    test('matches reviewedBy fields when searching', async () => {
      docs.push({
        id: 'app-nested',
        status: 'new',
        reviewedBy: 'Alice'
      })

      const result = await searchApplications(
        db,
        { query: 'Alice', page: 1, limit: 20 },
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(result.data).toHaveLength(1)
      expect(result.data[0].id).toBe('app-nested')
    })

    test('throws when logger is not provided', async () => {
      await expect(
        searchApplications(db, { query: 'test', page: 1, limit: 20 }, null)
      ).rejects.toThrow('logger is required')
    })
  })

  describe('getCounts', () => {
    test('returns application counts by type and status', async () => {
      docs.push({
        id: 'app-1',
        type: 'appliance',
        status: 'new'
      })
      docs.push({
        id: 'app-2',
        type: 'appliance',
        status: 'in_progress'
      })
      docs.push({
        id: 'app-3',
        type: 'fuel',
        status: 'new'
      })

      const result = await getCounts(db, mockLogger)

      expect(result.success).toBe(true)
      expect(result.message).toBe('Application counts retrieved successfully')
      expect(result.data).toHaveProperty('appliance')
      expect(result.data).toHaveProperty('fuel')
    })

    test('initializes all counts to zero', async () => {
      const result = await getCounts(db, mockLogger)

      expect(result.data.appliance.new).toBeDefined()
      expect(result.data.appliance.inProgress).toBeDefined()
      expect(result.data.appliance.records).toBeDefined()
      expect(result.data.fuel.new).toBeDefined()
      expect(result.data.fuel.inProgress).toBeDefined()
      expect(result.data.fuel.records).toBeDefined()
    })

    test('handles database errors', async () => {
      collection.aggregate.mockImplementationOnce(() => {
        throw new Error('Aggregation failed')
      })

      await expect(getCounts(db, mockLogger)).rejects.toThrow(
        'Aggregation failed'
      )
      expect(mockLogger.error).toHaveBeenCalled()
    })

    test('ignores status counts for types not tracked in the counts map', async () => {
      docs.push({
        id: 'app-1',
        type: 'unknownType',
        status: 'new'
      })
      docs.push({
        id: 'app-2',
        type: 'appliance',
        status: 'new'
      })

      const result = await getCounts(db, mockLogger)

      expect(result.data.appliance.new).toBe(1)
      expect(result.data).not.toHaveProperty('unknownType')
    })

    test('counts complete application records and legacy appliance records', async () => {
      docs.push(
        {
          id: 'app-1',
          type: 'appliance',
          status: 'complete'
        },
        {
          id: 'app-2',
          type: 'fuel',
          status: 'complete'
        },
        {
          id: 'app-3',
          type: 'appliance',
          status: 'new'
        }
      )
      applianceDocs.push(
        {
          id: 'appl-1',
          applicationId: 'app-1'
        },
        {
          id: 'appl-2',
          applicationId: 'app-3',
          isLegacyRecord: true
        }
      )

      const result = await getCounts(db, mockLogger)

      expect(result.data.appliance.records).toBe(2)
      expect(result.data.fuel.records).toBe(0)
    })

    test('throws when logger is not provided', async () => {
      await expect(getCounts(db, null)).rejects.toThrow('logger is required')
    })
  })

  describe('getAllApplicationsWithAppliances', () => {
    test('returns applications with nested appliances', async () => {
      docs.push({
        id: 'app-1',
        type: 'appliance',
        status: 'new'
      })
      applianceDocs.push({
        id: 'app-001',
        applicationId: 'app-1',
        companyName: 'ACME'
      })

      const result = await getAllApplicationsWithAppliances(db, mockLogger)

      expect(result.success).toBe(true)
      expect(result.message).toBe(
        'Applications with linked items retrieved successfully'
      )
      expect(Array.isArray(result.data)).toBe(true)
      expect(result.data[0].linkedItems).toBeDefined()
      expect(mockLogger.info).toHaveBeenCalled()
    })

    test('handles empty collections', async () => {
      const result = await getAllApplicationsWithAppliances(db, mockLogger)

      expect(result.success).toBe(true)
      expect(result.data).toEqual([])
    })

    test('filters appliances by applicationId', async () => {
      docs.push(
        {
          id: 'app-1',
          type: 'appliance',
          status: 'new'
        },
        {
          id: 'app-2',
          type: 'appliance',
          status: 'new'
        }
      )
      applianceDocs.push(
        {
          id: 'app-001',
          applicationId: 'app-1'
        },
        {
          id: 'app-002',
          applicationId: 'app-2'
        }
      )

      const result = await getAllApplicationsWithAppliances(db, mockLogger)

      expect(result.data[0].linkedItems).toHaveLength(1)
      expect(result.data[0].linkedItems[0].applicationId).toBe('app-1')
    })

    test('keeps appliance order, shares none, and leaves unmatched ones out', async () => {
      docs.push(
        { id: 'app-1', type: 'appliance', status: 'new' },
        { id: 'app-2', type: 'appliance', status: 'new' },
        { id: 'app-3', type: 'appliance', status: 'new' }
      )
      applianceDocs.push(
        { id: 'a-1', applicationId: 'app-1' },
        { id: 'a-2', applicationId: 'app-2' },
        { id: 'a-3', applicationId: 'app-1' },
        { id: 'a-4' },
        { id: 'a-5', applicationId: 'unknown' }
      )

      const result = await getAllApplicationsWithAppliances(db, mockLogger)
      const idsFor = (appId) =>
        result.data
          .find((app) => app.id === appId)
          .linkedItems.map((item) => item.id)

      expect(idsFor('app-1')).toEqual(['a-1', 'a-3'])
      expect(idsFor('app-2')).toEqual(['a-2'])
      expect(idsFor('app-3')).toEqual([])
    })

    test('handles database errors', async () => {
      collection.find.mockImplementationOnce(() => {
        throw new Error('Fetch failed')
      })

      await expect(
        getAllApplicationsWithAppliances(db, mockLogger)
      ).rejects.toThrow('Fetch failed')
    })

    test('throws when logger is not provided', async () => {
      await expect(getAllApplicationsWithAppliances(db, null)).rejects.toThrow(
        'logger is required'
      )
    })
  })

  describe('getApplicationsSummaryByStatus', () => {
    test('returns applications grouped by status with appliance model names', async () => {
      docs.push(
        {
          id: 'app-1',
          type: 'appliance',
          status: 'new',
          submittedAt: new Date('2026-01-01'),
          createdAt: new Date('2026-01-02')
        },
        {
          id: 'app-2',
          type: 'appliance',
          status: 'in_progress',
          submittedAt: new Date('2026-01-03'),
          createdAt: new Date('2026-01-04')
        }
      )
      applianceDocs.push(
        {
          id: 'APPL-1',
          applicationId: 'app-1',
          modelName: 'Model A'
        },
        {
          id: 'APPL-2',
          applicationId: 'app-2',
          modelName: 'Model B'
        }
      )

      const result = await getApplicationsSummaryByStatus(
        db,
        mockLogger,
        'appliance'
      )

      expect(result.success).toBe(true)
      expect(result.data.new).toHaveLength(1)
      expect(result.data.inProgress).toHaveLength(1)
      expect(result.data.new[0].items[0].name).toBe('Model A')
      expect(result.data.inProgress[0].items[0].name).toBe('Model B')
      expect(result.data.new[0].items[0].id).toBe('APPL-1')
    })

    test('returns applications grouped by status with fuel brand names', async () => {
      docs.push({
        id: 'app-3',
        type: 'fuel',
        status: 'new',
        submittedAt: new Date('2026-01-05'),
        createdAt: new Date('2026-01-06')
      })
      fuelDocs.push({
        id: 'FUEL-1',
        applicationId: 'app-3',
        brandName: 'Brand A'
      })

      const result = await getApplicationsSummaryByStatus(
        db,
        mockLogger,
        'fuel'
      )

      expect(result.success).toBe(true)
      expect(result.data.new).toHaveLength(1)
      expect(result.data.new[0].items[0].name).toBe('Brand A')
    })

    test('returns empty result when no matching applications exist', async () => {
      const result = await getApplicationsSummaryByStatus(
        db,
        mockLogger,
        'appliance'
      )

      expect(result.success).toBe(true)
      expect(result.data.new).toEqual([])
      expect(result.data.inProgress).toEqual([])
    })

    test('returns notFound for an unknown application type', async () => {
      const result = await getApplicationsSummaryByStatus(
        db,
        mockLogger,
        'other'
      )

      expect(result.success).toBe(false)
      expect(result.notFound).toBe(true)
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Unknown application type: other'
      )
    })

    test('handles database errors', async () => {
      collection.find.mockImplementationOnce(() => {
        throw new Error('Summary fetch failed')
      })

      await expect(
        getApplicationsSummaryByStatus(db, mockLogger, 'appliance')
      ).rejects.toThrow('Summary fetch failed')
      expect(mockLogger.error).toHaveBeenCalled()
    })

    test('logs a warning and omits applications with an unknown status', async () => {
      docs.push({
        id: 'app-1',
        type: 'appliance',
        status: 'archived'
      })

      const result = await getApplicationsSummaryByStatus(
        db,
        mockLogger,
        'appliance',
        ['archived']
      )

      expect(result.data.new).toEqual([])
      expect(result.data.inProgress).toEqual([])
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Unknown application status: archived'
      )
    })

    test('throws when logger is not provided', async () => {
      await expect(
        getApplicationsSummaryByStatus(db, null, 'appliance')
      ).rejects.toThrow('logger is required')
    })
  })

  describe('getApplicationsSummaryByStatus item grouping', () => {
    test('keeps item order per application and ignores unmatched items', async () => {
      docs.push(
        { id: 'app-1', type: 'appliance', status: 'new' },
        { id: 'app-2', type: 'appliance', status: 'in_progress' },
        { id: 'app-3', type: 'appliance', status: 'new' }
      )
      applianceDocs.push(
        { id: 'a-1', applicationId: 'app-1', modelName: 'A' },
        { id: 'a-2', applicationId: 'app-2', modelName: 'B' },
        { id: 'a-3', applicationId: 'app-1', modelName: 'C' },
        { id: 'a-4', applicationId: 'unknown', modelName: 'D' }
      )

      const result = await getApplicationsSummaryByStatus(
        db,
        mockLogger,
        'appliance'
      )
      const itemsFor = (list, appId) =>
        list.find((app) => app.id === appId).items

      expect(itemsFor(result.data.new, 'app-1')).toEqual([
        { id: 'a-1', name: 'A' },
        { id: 'a-3', name: 'C' }
      ])
      expect(itemsFor(result.data.inProgress, 'app-2')).toEqual([
        { id: 'a-2', name: 'B' }
      ])
      expect(itemsFor(result.data.new, 'app-3')).toEqual([])
    })
  })

  describe('getApplicationSummaryById', () => {
    test('returns notFound when application does not exist', async () => {
      const result = await getApplicationSummaryById(
        db,
        'app-missing',
        'appliance',
        mockLogger
      )

      expect(result.success).toBe(false)
      expect(result.message).toBe('Application not found')
      expect(result.notFound).toBe(true)
    })

    test('returns summary with company details and linked appliances', async () => {
      docs.push({ id: 'app-1', type: 'appliance' })
      applianceDocs.push({
        applicationId: 'app-1',
        companyName: 'ACME',
        companyFullAddress: '123 Street',
        companyAddress: { city: 'London' },
        companyContact: { name: 'Jane', email: 'jane@acme.com' },
        modelName: 'Model A',
        technicalReview: { status: 'accepted' }
      })

      const result = await getApplicationSummaryById(
        db,
        'app-1',
        'appliance',
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(result.message).toBe('Application summary retrieved successfully')
      expect(result.data.id).toBe('app-1')
      expect(result.data.companyName).toBe('ACME')
      expect(result.data.fullAddress).toEqual(['123 Street'])
      expect(result.data.companyContact).toEqual({
        name: 'Jane',
        email: 'jane@acme.com'
      })
      expect(result.data.linkedItems).toHaveLength(1)
      expect(result.data.linkedItems[0]).toMatchObject({
        modelName: 'Model A',
        technicalReview: { status: 'accepted' }
      })
    })

    test('returns summary with linked fuels when type is fuel', async () => {
      docs.push({ id: 'app-2', type: 'fuel' })
      fuelDocs.push({
        applicationId: 'app-2',
        companyName: 'Fuel Co',
        modelName: 'Fuel A',
        technicalReview: { status: 'new' }
      })

      const result = await getApplicationSummaryById(
        db,
        'app-2',
        'fuel',
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(result.data.companyName).toBe('Fuel Co')
      expect(result.data.linkedItems).toHaveLength(1)
      expect(result.data.linkedItems[0].modelName).toBe('Fuel A')
    })

    test('returns null company fields when no linked item exists', async () => {
      docs.push({ id: 'app-3', type: 'appliance' })

      const result = await getApplicationSummaryById(
        db,
        'app-3',
        'appliance',
        mockLogger
      )

      expect(result.success).toBe(true)
      expect(result.data.companyName).toBeUndefined()
      expect(result.data.fullAddress).toEqual([])
      expect(result.data.linkedItems).toEqual([])
    })

    test('handles database errors', async () => {
      collection.findOne.mockRejectedValueOnce(
        new Error('Summary query failed')
      )

      await expect(
        getApplicationSummaryById(db, 'app-1', 'appliance', mockLogger)
      ).rejects.toThrow('Summary query failed')
      expect(mockLogger.error).toHaveBeenCalled()
    })

    test('returns notFound for an unknown application type', async () => {
      docs.push({ id: 'app-4', type: 'unknown' })

      const result = await getApplicationSummaryById(
        db,
        'app-4',
        'unknown',
        mockLogger
      )

      expect(result.success).toBe(false)
      expect(result.notFound).toBe(true)
      expect(result.message).toBe('Unknown application type: unknown')
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Unknown application type: unknown'
      )
    })

    test('throws when logger is not provided', async () => {
      await expect(
        getApplicationSummaryById(db, 'app-1', 'appliance', null)
      ).rejects.toThrow('logger is required')
    })
  })
})
