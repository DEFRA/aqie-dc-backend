import { describe, expect, test, vi } from 'vitest'
import {
  QUARANTINE_COLLECTION,
  RUNS_COLLECTION,
  finishRun,
  quarantineRow,
  startRun
} from './migration-quarantine.js'

function createDb() {
  const collections = {}
  return {
    collections,
    collection: (name) =>
      (collections[name] ??= {
        insertOne: vi.fn().mockResolvedValue({}),
        createIndex: vi.fn().mockResolvedValue('idx')
      })
  }
}

describe('migration-quarantine', () => {
  test('quarantineRow stores raw row with run context', async () => {
    const db = createDb()
    const run = await startRun(db, { sourceFile: 'a.xlsx', mode: 'dry-run' })

    await quarantineRow(db, run, {
      entity: 'Appliances',
      sheetName: 'S',
      rowNumber: 5,
      reason: 'MISSING_KEY',
      error: new Error('Missing id'),
      row: { a: 1 }
    })

    const entry =
      db.collections[QUARANTINE_COLLECTION].insertOne.mock.calls[0][0]
    expect(entry).toMatchObject({
      runId: run.runId,
      rowNumber: 5,
      rawRow: { a: 1 },
      status: 'pending',
      error: 'Missing id'
    })
    expect(run.quarantined).toBe(1)
  })

  test('quarantineRow does not throw when the write fails', async () => {
    const db = createDb()
    const run = await startRun(db, { sourceFile: 'a.xlsx', mode: 'run' })
    db.collection(QUARANTINE_COLLECTION).insertOne.mockRejectedValue(
      new Error('down')
    )
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(
      quarantineRow(db, run, {
        entity: 'X',
        rowNumber: 1,
        error: 'bad',
        row: {}
      })
    ).resolves.toBeUndefined()
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  test('finishRun flags unreconciled totals', async () => {
    const db = createDb()
    const run = await startRun(db, { sourceFile: 'a.xlsx', mode: 'run' })
    vi.spyOn(console, 'log').mockImplementation(() => {})

    const summary = await finishRun(db, run, [
      { rowsRead: 10, inserted: 5, updated: 2, skipped: 2 }
    ])

    expect(summary.reconciled).toBe(false)
    expect(db.collections[RUNS_COLLECTION].insertOne).toHaveBeenCalled()
  })
})
