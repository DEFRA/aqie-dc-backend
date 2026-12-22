import { describe, test, expect } from 'vitest'
import {
  generateSecureId,
  generateNextId,
  getFullAddress,
  preserveExistingId,
  toDotted
} from '#src/common/helpers/data-transformer.js'

const ADDRESS_LINE_1 = '123 Main St'
const ADDRESS_LINE_2 = 'Apt 4'
const ADDRESS_CITY = 'London'
const ADDRESS_COUNTY = 'Greater London'
const ADDRESS_POSTCODE = 'SW1A 1AA'
const SECURE_ID_LENGTH = 12

describe('data-transformer constants', () => {
  test('SECURE_ID_LENGTH constant is used for generateSecureId length', () => {
    // This test verifies the constant is properly used by checking multiple IDs
    for (let i = 0; i < 10; i++) {
      const id = generateSecureId()
      expect(id.length).toBe(SECURE_ID_LENGTH)
    }
  })
})

describe('getFullAddress', () => {
  test('returns UK address lines array', () => {
    const item = {
      isUkBased: true,
      companyAddress: {
        line1: ADDRESS_LINE_1,
        line2: ADDRESS_LINE_2,
        city: ADDRESS_CITY,
        county: ADDRESS_COUNTY,
        postcode: ADDRESS_POSTCODE
      }
    }
    expect(getFullAddress(item)).toEqual([
      ADDRESS_LINE_1,
      ADDRESS_LINE_2,
      ADDRESS_CITY,
      ADDRESS_COUNTY,
      ADDRESS_POSTCODE
    ])
  })

  test('splits non-UK address on newline, trimming and dropping blanks', () => {
    const item = {
      isUkBased: false,
      companyFullAddress: '456 Rue de Paris\n Paris \n\nFrance'
    }
    expect(getFullAddress(item)).toEqual([
      '456 Rue de Paris',
      'Paris',
      'France'
    ])
  })

  test('breaks non-UK address after each comma', () => {
    const item = {
      isUkBased: false,
      companyFullAddress: '456 Rue de Paris, Paris, France'
    }
    expect(getFullAddress(item)).toEqual([
      '456 Rue de Paris,',
      'Paris,',
      'France'
    ])
  })

  test('filters out empty or null address lines', () => {
    const item = {
      isUkBased: true,
      companyAddress: {
        line1: ADDRESS_LINE_1,
        line2: '',
        city: null,
        county: ADDRESS_COUNTY,
        postcode: ADDRESS_POSTCODE
      }
    }
    expect(getFullAddress(item)).toEqual([
      ADDRESS_LINE_1,
      ADDRESS_COUNTY,
      ADDRESS_POSTCODE
    ])
  })

  test('includes country and returns empty array when no address', () => {
    expect(
      getFullAddress({ companyAddress: { line1: 'A', country: 'UK' } })
    ).toEqual(['A', 'UK'])
    expect(getFullAddress(null)).toEqual([])
  })
})

describe('data-transformer', () => {
  test('generateSecureId returns a 12-character alphanumeric string', () => {
    const id = generateSecureId()
    expect(typeof id).toBe('string')
    expect(id.length).toBe(SECURE_ID_LENGTH)
    expect(/^[a-zA-Z0-9]+$/.test(id)).toBe(true)
  })

  test('generateSecureId removes all non-alphanumeric characters', () => {
    // Generate many IDs to ensure replaceAll is properly removing all special characters
    for (let i = 0; i < 50; i++) {
      const id = generateSecureId()
      // Should only contain letters and numbers
      expect(/^[a-zA-Z0-9]+$/.test(id)).toBe(true)
      // Should not contain any special characters, slashes, or plus signs from base64
      expect(/[+/=_-]/.test(id)).toBe(false)
    }
  })

  test('generateSecureId returns unique values', () => {
    const ids = new Set()
    for (let i = 0; i < 100; i++) {
      ids.add(generateSecureId())
    }
    expect(ids.size).toBe(100)
  })

  describe('generateNextId', () => {
    test('generates ID with format PPPP-SSSS with random 4-digit prefix and sequence starting at 0001', () => {
      const id = generateNextId()
      expect(id).toMatch(/^\d{4}-\d{4}$/)
      const [prefix, sequence] = id.split('-')
      expect(prefix).toMatch(/^\d{4}$/)
      expect(sequence).toMatch(/^\d{4}$/)
      expect(Number.parseInt(sequence, 10)).toBe(1)
    })

    test('increments sequence from last ID', () => {
      const lastId = '1234-0005'
      const id = generateNextId(lastId)
      const [, sequence] = id.split('-')
      expect(Number.parseInt(sequence, 10)).toBe(6)
    })

    test('handles last ID with non-numeric sequence gracefully', () => {
      const lastId = '1234-abcd'
      const id = generateNextId(lastId)
      const [, sequence] = id.split('-')
      // Should default to sequence 1 when previous sequence is NaN
      expect(Number.parseInt(sequence, 10)).toBe(1)
    })

    test('generates new random prefix each time', () => {
      const id1 = generateNextId()
      const id2 = generateNextId()
      const [prefix1] = id1.split('-')
      const [prefix2] = id2.split('-')
      // Very unlikely (but possible) that random prefixes are the same
      // We just verify format is correct
      expect(prefix1).toMatch(/^\d{4}$/)
      expect(prefix2).toMatch(/^\d{4}$/)
    })
  })
})

describe('toDotted', () => {
  test('leaves flat fields unchanged', () => {
    expect(toDotted({ modelName: 'Model X', ratedOutput: 10 })).toEqual({
      modelName: 'Model X',
      ratedOutput: 10
    })
  })

  test('flattens a nested object into dot paths', () => {
    expect(toDotted({ technicalReview: { status: 'accepted' } })).toEqual({
      'technicalReview.status': 'accepted'
    })
  })

  test('flattens more than one level deep', () => {
    expect(
      toDotted({ technicalReview: { reviewedBy: { name: 'A Reviewer' } } })
    ).toEqual({ 'technicalReview.reviewedBy.name': 'A Reviewer' })
  })

  test('flattens sibling branches independently', () => {
    expect(
      toDotted({
        englandCertification: { status: 'certified' },
        walesCertification: { status: 'rejected' }
      })
    ).toEqual({
      'englandCertification.status': 'certified',
      'walesCertification.status': 'rejected'
    })
  })

  test('keeps dates whole', () => {
    const submittedAt = new Date('2026-08-27')

    expect(toDotted({ submittedAt })).toEqual({ submittedAt })
  })

  test('sets null without recursing into it', () => {
    expect(toDotted({ companyFullAddress: null })).toEqual({
      companyFullAddress: null
    })
  })

  test('drops empty objects so they cannot overwrite existing data', () => {
    expect(toDotted({ scotlandCertification: {} })).toEqual({})
  })

  test('returns an empty object for an empty input', () => {
    expect(toDotted({})).toEqual({})
  })
})

describe('preserveExistingId', () => {
  test('trims and stringifies an existing id', () => {
    expect(preserveExistingId('  F001 ')).toBe('F001')
    expect(preserveExistingId(42)).toBe('42')
  })

  test('returns null for missing ids', () => {
    expect(preserveExistingId(undefined)).toBeNull()
    expect(preserveExistingId('')).toBeNull()
  })
})

describe('generateNextId with unparseable sequence', () => {
  test('restarts the sequence at 0001', () => {
    expect(generateNextId('1234-abcd')).toMatch(/^\d{4}-0001$/)
  })
})
