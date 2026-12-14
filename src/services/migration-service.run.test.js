import { describe, it, expect, vi, beforeEach } from 'vitest'

import { migrateFileToDatabase, MigrationError } from './migration-service.js'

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

describe('migrateFileToDatabase (execution)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.close.mockResolvedValue()
    mocks.connect.mockResolvedValue({
      db: vi.fn().mockReturnValue({}),
      close: mocks.close
    })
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

    expect(mocks.importFromExcel.mock.calls[0][2]).toEqual([{ type: 'fuels' }])
  })

  it('wraps importer failures and still closes the connection', async () => {
    mocks.importFromExcel.mockRejectedValueOnce(new Error('bad sheet'))

    await expect(
      migrateFileToDatabase(Buffer.from('data'), 'file.xlsx', 'fuels')
    ).rejects.toThrow(MigrationError)
    expect(mocks.close).toHaveBeenCalled()
  })
})
