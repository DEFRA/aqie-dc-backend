import { describe, expect, test } from 'vitest'
import { fuelSchema } from '../fuel-schema.js'
import fuelExample from '#src/sample-data/fuel-example.js'

describe('fuel-schema fuelSchema', () => {
  const validFuelPayload = structuredClone(fuelExample)

  test('accepts valid fuel payload from sample data', () => {
    const payload = structuredClone(validFuelPayload)

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeUndefined()
  })

  test.each([
    '07576796260',
    '+17576796260',
    '+447576796260',
    '+3537576796260',
    '07700 988 342',
    '+44 808 157 0123',
    '+44 7576 796 260',
    '0757 679 6260'
  ])('accepts valid phone: %s', (phone) => {
    const payload = {
      ...structuredClone(validFuelPayload),
      companyContact: {
        ...validFuelPayload.companyContact,
        phone
      }
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeUndefined()
  })

  test.each([
    '0757679626',
    '075767962600',
    '+7576796260',
    '+123456789',
    '+1234567890123456',
    '447576796260',
    '+44-7576796260',
    '+44-808-157-0123',
    'abc123',
    'not-a-number'
  ])('rejects invalid phone: %s', (phone) => {
    const payload = {
      ...structuredClone(validFuelPayload),
      companyContact: {
        ...validFuelPayload.companyContact,
        phone
      }
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeDefined()
    expect(error.details[0].type).toBe('string.pattern.base')
  })

  test('originalFuel.changes field is accepted as string', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      originalFuel: {
        manufacturer: 'Original Co',
        name: 'Original Fuel',
        isChangedOrMixed: true,
        changes: 'Changed bagging method'
      }
    }

    const { value, error } = fuelSchema.validate(payload)

    expect(error).toBeUndefined()
    expect(value.originalFuel.changes).toBe('Changed bagging method')
  })

  test('valid phone with country code passes', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      companyContact: {
        ...validFuelPayload.companyContact,
        phone: '+447405334441'
      }
    }

    const { value, error } = fuelSchema.validate(payload)

    expect(error).toBeUndefined()
    expect(value.companyContact.phone).toBe('+447405334441')
  })

  test('optional phone -> absent defaults to null', () => {
    const payload = structuredClone(validFuelPayload)

    delete payload.companyContact.phone

    const { value, error } = fuelSchema.validate(payload)

    expect(error).toBeUndefined()
    expect(value.companyContact.phone).toBeNull()
  })

  test('invalid phone -> validation error', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      companyContact: {
        ...validFuelPayload.companyContact,
        phone: '###bad###'
      }
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeDefined()
    expect(error.details[0].type).toBe('string.pattern.base')
  })

  test('invalid phone format -> validation error', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      companyContact: {
        ...validFuelPayload.companyContact,
        phone: '!!!invalid!!!'
      }
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeDefined()
    expect(error.details[0].type).toBe('string.pattern.base')
  })

  test('phone longer than allowed length -> validation error', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      companyContact: {
        ...validFuelPayload.companyContact,
        phone: '+12345678901276'
      }
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeDefined()
    expect(error.details[0].type).toBe('string.pattern.base')
  })

  test('isUkBased false -> companyAddress fields optional', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      isUkBased: false,
      companyFullAddress: '789 International Ave'
    }

    delete payload.companyAddress

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeUndefined()
  })

  test('isUkBased false -> companyFullAddress required', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      isUkBased: false,
      companyFullAddress: undefined
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeDefined()
    expect(error.details[0].path).toEqual(['companyFullAddress'])
  })

  test('isUkBased true -> companyAddress.line1 required', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      companyAddress: {
        ...validFuelPayload.companyAddress,
        line1: undefined
      }
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeDefined()
    expect(error.details[0].path).toEqual(['companyAddress', 'line1'])
  })

  test('isUkBased true -> companyAddress.city required', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      isUkBased: true,
      companyAddress: {
        uprn: '10012345678',
        line1: '456 Factory Road',
        line2: 'Unit 7',
        city: undefined,
        county: 'West Midlands',
        postcode: 'B1 2AB'
      }
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeDefined()
    expect(error.details[0].path).toEqual(['companyAddress', 'city'])
  })

  test('isUkBased true -> companyAddress.postcode required', () => {
    const payload = {
      ...structuredClone(validFuelPayload),
      companyAddress: {
        uprn: '10012345678',
        line1: '456 Factory Road',
        line2: 'Unit 7',
        city: 'Liverpool',
        county: 'West Midlands',
        postcode: undefined
      }
    }

    const { error } = fuelSchema.validate(payload)

    expect(error).toBeDefined()
    expect(error.details[0].path).toEqual(['companyAddress', 'postcode'])
  })
})
