import { describe, test, expect, beforeEach, vi } from 'vitest'

import { updateItemVisibility } from '../item-visibility.js'
import { calculateItemStatus } from '../item-status.js'

vi.mock('../item-status.js', () => ({
  calculateItemStatus: vi.fn()
}))

const certifiedInEngland = {
  englandCertification: { status: 'certified' },
  scotlandCertification: { status: 'awaiting_decision' },
  walesCertification: { status: 'awaiting_decision' },
  nIrelandCertification: { status: 'awaiting_decision' }
}

describe('item-visibility', () => {
  let db
  let collection
  let mockLogger

  beforeEach(() => {
    mockLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    collection = { findOne: vi.fn(), updateOne: vi.fn() }
    db = { collection: vi.fn().mockReturnValue(collection) }
  })

  describe('updateItemVisibility', () => {
    const acceptedAndCertified = {
      technicalReview: { status: 'accepted' },
      ...certifiedInEngland
    }

    const reviewedBy = { name: 'Jane Doe', email: 'jane.doe@example.com' }

    beforeEach(() => {
      calculateItemStatus.mockReset()
    })

    test('sets visibility and recalculates status', async () => {
      collection.findOne.mockResolvedValue(acceptedAndCertified)
      collection.updateOne.mockResolvedValue({ matchedCount: 1 })
      calculateItemStatus.mockResolvedValue('hidden')

      const result = await updateItemVisibility(
        db,
        'APP-1',
        false,
        mockLogger,
        reviewedBy,
        'appliance'
      )

      expect(collection.updateOne).toHaveBeenCalledWith(
        { id: 'APP-1' },
        { $set: { isVisibleToPublic: false, updatedAt: expect.any(Date) } }
      )
      expect(result).toEqual({ success: true })
    })

    test('requires reviewedBy', async () => {
      await expect(
        updateItemVisibility(db, 'APP-1', false, mockLogger)
      ).rejects.toThrow('reviewedBy is required')
      expect(collection.updateOne).not.toHaveBeenCalled()
    })

    test('attributes the recalculation to the signed-in user', async () => {
      collection.findOne.mockResolvedValue(acceptedAndCertified)
      collection.updateOne.mockResolvedValue({ matchedCount: 1 })
      calculateItemStatus.mockResolvedValue('hidden')

      await updateItemVisibility(
        db,
        'APP-1',
        false,
        mockLogger,
        reviewedBy,
        'appliance'
      )

      expect(calculateItemStatus).toHaveBeenCalledWith(
        db,
        'appliance',
        'APP-1',
        {
          logger: mockLogger,
          actor: {
            name: 'Jane Doe',
            email: 'jane.doe@example.com',
            type: 'user'
          }
        }
      )
    })

    test('uses the Fuels collection and fuel status for type fuel', async () => {
      collection.findOne.mockResolvedValue(acceptedAndCertified)
      collection.updateOne.mockResolvedValue({ matchedCount: 1 })
      calculateItemStatus.mockResolvedValue('hidden')

      const result = await updateItemVisibility(
        db,
        'FUEL-1',
        false,
        mockLogger,
        reviewedBy,
        'fuel'
      )

      expect(db.collection).toHaveBeenCalledWith('Fuels')
      expect(calculateItemStatus).toHaveBeenCalledWith(
        db,
        'fuel',
        'FUEL-1',
        expect.objectContaining({ logger: mockLogger })
      )
      expect(result).toEqual({ success: true })
    })

    test('rejects an unsupported type', async () => {
      await expect(
        updateItemVisibility(db, 'X-1', true, mockLogger, reviewedBy, 'widget')
      ).rejects.toThrow('Unsupported item type: widget')
    })

    test('returns not found when appliance missing', async () => {
      collection.findOne.mockResolvedValue(null)

      const result = await updateItemVisibility(
        db,
        'missing',
        true,
        mockLogger,
        reviewedBy,
        'appliance'
      )

      expect(result.notFound).toBe(true)
      expect(collection.updateOne).not.toHaveBeenCalled()
    })

    test.each([
      ['review is pending', { technicalReview: { status: 'pending' } }],
      ['review is rejected', { technicalReview: { status: 'rejected' } }],
      ['no review exists', {}],
      [
        'accepted but not certified anywhere',
        { technicalReview: { status: 'accepted' } }
      ]
    ])('returns incomplete when %s', async (_label, item) => {
      collection.findOne.mockResolvedValue({ ...item })

      const result = await updateItemVisibility(
        db,
        'APP-1',
        false,
        mockLogger,
        reviewedBy,
        'appliance'
      )

      expect(result.incomplete).toBe(true)
      expect(collection.updateOne).not.toHaveBeenCalled()
      expect(calculateItemStatus).not.toHaveBeenCalled()
    })

    test('rethrows and logs status calculation errors', async () => {
      collection.findOne.mockResolvedValue(acceptedAndCertified)
      collection.updateOne.mockResolvedValue({ matchedCount: 1 })
      calculateItemStatus.mockRejectedValue(new Error('calc failed'))

      await expect(
        updateItemVisibility(
          db,
          'APP-1',
          true,
          mockLogger,
          reviewedBy,
          'appliance'
        )
      ).rejects.toThrow('calc failed')
      expect(mockLogger.error).toHaveBeenCalled()
    })
  })
})
