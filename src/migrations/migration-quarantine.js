/**
 * Durable record of rows the Excel import could not load.
 * MigrationQuarantine: one document per rejected row, tagged with runId.
 * MigrationRuns: one summary document per import run, for comparing runs.
 *
 * Before the final real run, drop both
 * collections (db.MigrationQuarantine.drop(), db.MigrationRuns.drop()) so they
 * only hold that run. After the migration is signed off, this file, its test
 * and the startRun/quarantineRow/finishRun calls in excel-importer.js can be
 * removed (the collections can be kept as the audit record or dropped).
 */

import { randomUUID } from 'node:crypto'

export const QUARANTINE_COLLECTION = 'MigrationQuarantine'
export const RUNS_COLLECTION = 'MigrationRuns'

export const QUARANTINE_REASONS = {
  MISSING_KEY: 'MISSING_KEY',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  DB_ERROR: 'DB_ERROR'
}

export async function ensureQuarantineIndexes(db) {
  await db
    .collection(QUARANTINE_COLLECTION)
    .createIndex({ runId: 1, entity: 1, rowNumber: 1 }, { unique: true })
  await db.collection(RUNS_COLLECTION).createIndex({ runId: 1 })
}

export async function startRun(db, { sourceFile, mode }) {
  await ensureQuarantineIndexes(db)
  return {
    runId: randomUUID(),
    sourceFile,
    mode,
    startedAt: new Date(),
    quarantined: 0
  }
}

/**
 * Writes immediately so a crash mid-run loses nothing. Never throws: if the
 * write fails the full row is logged so it is still recoverable.
 */
export async function quarantineRow(
  db,
  run,
  { entity, sheetName, rowNumber, reason, error, row, transformed = null }
) {
  const entry = {
    runId: run.runId,
    mode: run.mode,
    sourceFile: run.sourceFile,
    sheetName,
    entity,
    rowNumber,
    reason,
    error: error?.message ?? String(error),
    validationDetails: error?.errInfo?.details ?? null,
    rawRow: row,
    transformed,
    status: 'pending',
    createdAt: new Date()
  }

  run.quarantined++
  try {
    await db.collection(QUARANTINE_COLLECTION).insertOne(entry)
  } catch (writeError) {
    console.error(
      `Quarantine write failed (${writeError.message}); row: ${JSON.stringify(entry)}`
    )
  }
}

/**
 * Persists the run summary and checks every row read is accounted for:
 * rowsRead = inserted + updated + skipped (skipped includes quarantined).
 */
export async function finishRun(db, run, allResults) {
  const totals = allResults.reduce(
    (sum, r) => ({
      rowsRead: sum.rowsRead + (r.rowsRead ?? 0),
      inserted: sum.inserted + (r.inserted ?? 0),
      updated: sum.updated + (r.updated ?? 0),
      skipped: sum.skipped + (r.skipped ?? 0)
    }),
    { rowsRead: 0, inserted: 0, updated: 0, skipped: 0 }
  )

  const accountedFor = totals.inserted + totals.updated + totals.skipped
  const summary = {
    runId: run.runId,
    mode: run.mode,
    sourceFile: run.sourceFile,
    startedAt: run.startedAt,
    finishedAt: new Date(),
    ...totals,
    quarantined: run.quarantined,
    reconciled: accountedFor === totals.rowsRead
  }

  await db.collection(RUNS_COLLECTION).insertOne(summary)

  console.log(
    `Migration run ${run.runId}: ${summary.quarantined} row(s) quarantined, ` +
      `reconciled=${summary.reconciled} (${QUARANTINE_COLLECTION}, ${RUNS_COLLECTION})`
  )
  return summary
}
