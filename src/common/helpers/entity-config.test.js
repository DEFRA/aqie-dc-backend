import { afterEach, describe, expect, test, vi } from 'vitest'
import { ENTITY_CONFIG, ENTITY_TYPES } from './entity-config.js'

const { transform, buildActions } = ENTITY_CONFIG[ENTITY_TYPES.APPLIANCES]

const baseRow = () => ({
  'Appliance ID': 9001,
  'Appliance Name (Title)': 'Stove X',
  'Fuel Types': 'Mineral'
})

describe('legacy appliances with no review dates and no certification', () => {
  afterEach(() => vi.restoreAllMocks())

  test.each([
    ['a reviewer is assigned', { 'Reviewer Assign Date': '2020-01-05' }],
    [
      'no reviewer but a country has a publish date',
      { 'Wales Publish Date': '2020-01-05' }
    ]
  ])('%s: accepted by System, hidden and flagged', (_label, extra) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const row = { ...baseRow(), ...extra }

    const appliance = transform(row)
    const actions = buildActions(row, { ...appliance, id: '2026-0001' })

    expect(appliance.modelName).toBe('Stove X')
    expect(appliance.legacy.comments).toEqual([
      expect.stringContaining('This record has been hidden and needs review')
    ])
    expect(appliance.isVisibleToPublic).toBe(false)
    expect(appliance.technicalReview.status).toBe('accepted')
    expect(appliance.technicalReview.reviewedBy).toEqual({ name: 'System' })
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({
      action: 'acceptedAtApplication',
      completedBy: { name: 'System', type: 'system' }
    })
    expect(
      log.mock.calls.some(([message]) =>
        String(message).includes(
          'Technical review needed for legacy appliance 9001'
        )
      )
    ).toBe(true)
  })

  test('accepted by System but hidden and flagged when no reviewer is assigned and no country has a publish date', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const row = baseRow()

    const appliance = transform(row)
    const actions = buildActions(row, { ...appliance, id: '2026-0001' })

    expect(appliance.technicalReview.status).toBe('accepted')
    expect(appliance.technicalReview.reviewedBy).toEqual({ name: 'System' })
    expect(appliance.isVisibleToPublic).toBe(false)
    expect(appliance.legacy.comments).toEqual([
      expect.stringContaining(
        'set to Accepted by the system but it looks like a rejected record'
      )
    ])
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({
      action: 'acceptedAtApplication',
      completedBy: { name: 'System', type: 'system' }
    })
  })

  test('an appliance with a reviewer approve date is left alone', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const appliance = transform({
      ...baseRow(),
      'Reviewer Approve Date': '2020-01-05'
    })

    expect(appliance.modelName).toBe('Stove X')
    expect(appliance.technicalReview.status).toBe('accepted')
  })
})

describe('country certification for Draft or empty statuses', () => {
  afterEach(() => vi.restoreAllMocks())

  test('awaiting_decision when the technical review is accepted', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const row = {
      ...baseRow(),
      'Reviewer Approve Date': '2020-01-05',
      'England Status': 'Draft (10)',
      'Wales Status': 'Rejected by DA (80)'
    }

    const appliance = transform(row)

    expect(appliance.englandCertification.status).toBe('awaiting_decision')
    expect(appliance.scotlandCertification.status).toBe('awaiting_decision')
    expect(appliance.walesCertification.status).toBe('uncertified')
  })

  test('stays new when the technical review is rejected', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const row = {
      ...baseRow(),
      'Reviewer Reject Date': '2020-01-05',
      'England Status': 'Draft (10)'
    }

    const appliance = transform(row)

    expect(appliance.technicalReview.status).toBe('rejected')
    expect(appliance.englandCertification.status).toBe('new')
    expect(appliance.scotlandCertification.status).toBe('new')
  })
})

describe('legacy fuels with actions', () => {
  afterEach(() => vi.restoreAllMocks())

  test('fuels config has buildActions function', () => {
    const fuelConfig = ENTITY_CONFIG[ENTITY_TYPES.FUELS]
    expect(fuelConfig.buildActions).toBeDefined()
    expect(typeof fuelConfig.buildActions).toBe('function')
    expect(fuelConfig.buildActions.name).toBe('buildFuelActions')
  })

  test('fuels config uses id as uniqueKey', () => {
    const fuelConfig = ENTITY_CONFIG[ENTITY_TYPES.FUELS]
    expect(fuelConfig.uniqueKey).toBe('id')
  })

  test('fuels generate actions with itemType=fuel', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})

    const { transform: fuelTransform, buildActions: buildFuelActions } =
      ENTITY_CONFIG[ENTITY_TYPES.FUELS]

    const fuelRow = {
      'Fuel ID': 'F001',
      'Manufacturer Name': 'Test Fuel Co',
      'Manufacturer Address': '123 Main St',
      'Brand Name': 'Premium Fuel',
      'Fuel Name': 'Wood Pellets',
      'Fuel Bagging': 'Bagged',
      'Reviewed By (User)': 'John Smith <john@example.com>',
      'Reviewer Approve Date': '2020-01-05',
      'England Status': 'Published (600)',
      'England Assigned Date': '2020-01-01',
      'England Publish Date': '2020-01-05',
      'England User': 'Jane Doe <jane@example.com>',
      'Scotland Status': null,
      'Wales Status': null,
      'N Ireland Status': null
    }

    const fuel = fuelTransform(fuelRow)
    const fuelWithId = { ...fuel, id: '2026-0001' }
    const actions = buildFuelActions(fuelRow, fuelWithId)

    // Verify fuel has technicalReview and certifications
    expect(fuel.technicalReview).toBeDefined()
    expect(fuel.technicalReview.status).toBe('accepted')
    expect(fuel.englandCertification).toBeDefined()
    expect(fuel.englandCertification.status).toBe('certified')

    // Verify actions were created
    expect(Array.isArray(actions)).toBe(true)
    expect(actions.length).toBeGreaterThan(0)

    // Verify all actions have fuel itemType
    actions.forEach((action) => {
      expect(action.itemType).toBe('fuel')
      expect(action.itemId).toBe('2026-0001')
      expect(action.action).toBeDefined()
      expect(action.completedAt).toBeDefined()
    })

    // Should have both application-level and country-level actions
    const actionTypes = actions.map((a) => a.action)
    expect(actionTypes).toContain('acceptedAtApplication')
    expect(actionTypes).toContain('sentForCertification')
    expect(actionTypes).toContain('certified')
  })
})

describe('1900-01-01 date replacement (agreed takeover date)', () => {
  afterEach(() => vi.restoreAllMocks())

  test('replaces 1900-01-01 with 2018-11-21 in country publish dates', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const row = {
      ...baseRow(),
      'England Publish Date': '01/01/1900',
      'England Status': 'Published (600)',
      'Reviewer Approve Date': '2020-01-05'
    }

    const appliance = transform(row)

    expect(appliance.englandCertification.decidedAt).toEqual(
      new Date('2018-11-21T00:00:00.000Z')
    )
    expect(appliance.publishedDate).toEqual(
      new Date('2018-11-21T00:00:00.000Z')
    )
    expect(
      log.mock.calls.some(([message]) =>
        String(message).includes('Replaced date in 1900 or earlier')
      )
    ).toBe(true)
  })

  test('replaces Excel date cells read as 1899-12-31 and any date in 1900 or earlier', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const values = [
      new Date('1899-12-31T00:00:00.000Z'),
      '1899-12-31',
      '15/06/1900',
      '01/03/1850'
    ]

    values.forEach((value) => {
      const appliance = transform({
        ...baseRow(),
        'Wales Publish Date': value,
        'Wales Status': 'Published (600)',
        'Reviewer Approve Date': '2020-01-05'
      })

      expect(appliance.walesCertification.decidedAt).toEqual(
        new Date('2018-11-21T00:00:00.000Z')
      )
    })
  })

  test('leaves typo years such as 0016 unrecognised and logs them', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})

    const appliance = transform({
      ...baseRow(),
      'Instructions Manual Date': '10/06/0016'
    })

    expect(appliance.instructionManual.publicationDate).toBeNull()
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Unrecognised Instructions Manual Date')
    )
  })

  test('replaces 1900-01-01 in various date formats', () => {
    const formats = ['01/01/1900', '1900-01-01', '1900/01/01', '01-01-1900']

    formats.forEach((dateFormat) => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const row = {
        ...baseRow(),
        'Scotland Publish Date': dateFormat,
        'Scotland Status': 'Published (600)',
        'Reviewer Approve Date': '2020-01-05'
      }

      const appliance = transform(row)

      expect(appliance.scotlandCertification.decidedAt).toEqual(
        new Date('2018-11-21T00:00:00.000Z')
      )
    })
  })
})

describe('Fuel brand name', () => {
  test('maps Fuel Name (Title) to brandName', () => {
    const { transform } = ENTITY_CONFIG[ENTITY_TYPES.FUELS]

    expect(
      transform({ 'Fuel ID': 'FUEL001', 'Fuel Name (Title)': 'Smokeless Coal' })
        .brandName
    ).toBe('Smokeless Coal')
  })
})

describe('Fuel legacy comments and linked applications', () => {
  test('maps Comments, Additional Comments and Linked Applications like appliances', () => {
    const { transform } = ENTITY_CONFIG[ENTITY_TYPES.FUELS]

    const fuel = transform({
      'Fuel ID': 'FUEL001',
      'Application Number': 'APP-9',
      Comments: '[01/02/2020 Alice] First note [03/04/2021 Bob] Second note',
      'Additional Comments': '  Extra  ',
      'Linked Applications': 'APP-1; APP-2, APP-3'
    })

    expect(fuel.legacy.comments.slice(0, 3)).toEqual([
      '[01/02/2020 Alice] First note',
      '[03/04/2021 Bob] Second note',
      'Extra'
    ])
    expect(fuel.legacy.applicationId).toBe('APP-9')
    expect(fuel.legacy.linkedApplicationIds).toEqual([
      'APP-1',
      'APP-2',
      'APP-3'
    ])
  })
})

describe('Fuel company address', () => {
  const { transform: transformFuel } = ENTITY_CONFIG[ENTITY_TYPES.FUELS]

  test('joins address columns with new lines, trimming trailing commas and skipping blanks', () => {
    const fuel = transformFuel({
      'Fuel ID': 'FUEL001',
      'Manufacturer Address 1': '1 High St,',
      'Manufacturer Address 2': '  ',
      'Manufacturer Address 3': 'Unit 7 ,',
      'Manufacturer Town / City': 'Leeds',
      'Manufacturer Postcode': 'LS1 1AA',
      'Manufacturer Country': 'England'
    })

    expect(fuel.companyFullAddress).toBe(
      '1 High St\nUnit 7\nLeeds\nLS1 1AA\nEngland'
    )
  })

  test('leaves companyFullAddress undefined when all columns are blank', () => {
    expect(
      transformFuel({ 'Fuel ID': 'FUEL001' }).companyFullAddress
    ).toBeUndefined()
  })
})

describe('MSF detection for fuels', () => {
  const { transform: transformFuel } = ENTITY_CONFIG[ENTITY_TYPES.FUELS]

  afterEach(() => vi.restoreAllMocks())

  const baseFuelRow = () => ({
    'Fuel ID': 'FUEL001',
    'Manufacturer Name': 'Fuel Corp',
    'Additional Condition Comments': ''
  })

  test('sets isMSF to true when England Statutory Instruments contains "Footnote 8"', () => {
    const row = {
      ...baseFuelRow(),
      'England Statutory Instruments': 'Article 15(11) Footnote 8',
      'Reviewer Approve Date': '2020-01-05'
    }

    const fuel = transformFuel(row)

    expect(fuel.isMSF).toBe(true)
  })

  test('sets isMSF to true when Footnote 8 appears anywhere in the string', () => {
    const formats = [
      'Footnote 8',
      'Some text Footnote 8 more text',
      'Footnote 8 (Multi-fuel)',
      'Contains Footnote 8 and other criteria'
    ]

    formats.forEach((text) => {
      const row = {
        ...baseFuelRow(),
        'England Statutory Instruments': text,
        'Reviewer Approve Date': '2020-01-05'
      }

      const fuel = transformFuel(row)

      expect(fuel.isMSF).toBe(true)
    })
  })

  test('sets isMSF to false when England Statutory Instruments does not contain "Footnote 8"', () => {
    const row = {
      ...baseFuelRow(),
      'England Statutory Instruments': 'Article 15(11) but no footnote',
      'Reviewer Approve Date': '2020-01-05'
    }

    const fuel = transformFuel(row)

    expect(fuel.isMSF).toBe(false)
  })

  test('sets isMSF to false when England Statutory Instruments is empty', () => {
    const row = {
      ...baseFuelRow(),
      'England Statutory Instruments': '',
      'Reviewer Approve Date': '2020-01-05'
    }

    const fuel = transformFuel(row)

    expect(fuel.isMSF).toBe(false)
  })

  test('sets isMSF to false when England Statutory Instruments is null/undefined', () => {
    const row = {
      ...baseFuelRow(),
      'Reviewer Approve Date': '2020-01-05'
    }

    const fuel = transformFuel(row)

    expect(fuel.isMSF).toBe(false)
  })
})
