/**
 * Excel importer (exceljs). Reads a sheet into row objects keyed by the header
 * row, runs the entity transform from entity-config.js and upserts by uniqueKey.
 */

import ExcelJS from 'exceljs'
import { ENTITY_CONFIG } from '../common/helpers/entity-config.js'
import {
  assertUniqueColumn,
  printMappingReport,
  printMigrationIssueSummary,
  reportImportedRow,
  reportSheetRows,
  reportSkippedTestRecord,
  reportValidationError,
  resetMigrationIssues
} from './migration-feedback.js'
import {
  QUARANTINE_REASONS,
  finishRun,
  quarantineRow,
  startRun
} from './migration-quarantine.js'

const HEADER_ROW = 1

// Plain value for a cell: text/number/boolean as-is (numbers as text), Dates kept, empty as null
function cellValue(value) {
  if (value === null || value === undefined || value === '') {
    return null
  }
  if (value instanceof Date) {
    return value
  }
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('')
    }
    if ('result' in value) {
      return cellValue(value.result)
    }
    if ('text' in value) {
      return cellValue(value.text)
    }
    return null
  }
  return String(value)
}

async function readSheetRows(filePath, sheetName) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(filePath)

  const sheet = workbook.getWorksheet(sheetName)
  if (!sheet) {
    throw new Error(`Sheet "${sheetName}" not found in Excel file`)
  }

  const headers = []
  sheet.getRow(HEADER_ROW).eachCell((cell, column) => {
    headers[column] = String(cellValue(cell.value) ?? '').trim()
  })

  const rows = []
  sheet.eachRow((sheetRow, rowNumber) => {
    if (rowNumber === HEADER_ROW) {
      return
    }

    const row = {}
    let hasValue = false
    headers.forEach((header, column) => {
      if (!header) {
        return
      }
      const value = cellValue(sheetRow.getCell(column).value)
      row[header] = value
      hasValue ||= value !== null
    })

    if (hasValue) {
      rows.push({ row, rowNumber })
    }
  })

  return rows
}

function createImportResults(collectionName) {
  return {
    entity: collectionName,
    inserted: 0,
    updated: 0,
    skipped: 0,
    rowsRead: 0,
    actionsCreated: 0,
    errors: []
  }
}

async function getLastId(collection, entityConfig) {
  const { generateId, idPattern, uniqueKey } = entityConfig
  if (!generateId) {
    return null
  }

  const last = await collection.findOne(
    { [uniqueKey]: { $regex: idPattern } },
    { sort: { _id: -1 }, projection: { [uniqueKey]: 1 } }
  )
  return last?.[uniqueKey] ?? null
}

async function findPreviousRecord(collection, entityConfig, row) {
  const { rerunKeyField, rerunKeyColumn, uniqueKey } = entityConfig
  if (!rerunKeyField) {
    return null
  }

  const rerunKeyValue = String(row[rerunKeyColumn] ?? '').trim()
  if (!rerunKeyValue) {
    return null
  }

  return collection.findOne(
    { [rerunKeyField]: rerunKeyValue },
    { projection: { [uniqueKey]: 1 } }
  )
}

async function quarantineMissingKey({
  db,
  run,
  collectionName,
  actualSheetName,
  rowNumber,
  row,
  document,
  uniqueKey,
  results
}) {
  const error = new Error(`Missing ${uniqueKey}`)
  results.errors.push({ row: rowNumber, error: error.message })
  await quarantineRow(db, run, {
    entity: collectionName,
    sheetName: actualSheetName,
    rowNumber,
    reason: QUARANTINE_REASONS.MISSING_KEY,
    error,
    row,
    transformed: document
  })
  results.skipped++
}

async function upsertDocument(
  db,
  collection,
  entityConfig,
  row,
  document,
  results
) {
  const { uniqueKey } = entityConfig
  const filter = { [uniqueKey]: document[uniqueKey] }
  const existing = await collection.findOne(filter)

  if (existing) {
    const { createdAt, ...updateDoc } = document
    await collection.updateOne(filter, {
      $set: updateDoc,
      $setOnInsert: { createdAt: existing.createdAt }
    })
    results.updated++
  } else {
    await collection.insertOne(document)
    results.inserted++
  }

  const actions = entityConfig.buildActions?.(row, document) ?? []
  if (existing && entityConfig.buildActions) {
    await db
      .collection('Actions')
      .deleteMany({ itemId: document[uniqueKey], isLegacyRecord: true })
  }
  if (actions.length > 0) {
    await db.collection('Actions').insertMany(actions)
    results.actionsCreated += actions.length
  }
}

async function handleRowError({
  db,
  run,
  collectionName,
  actualSheetName,
  rowNumber,
  row,
  document,
  error,
  results
}) {
  if (error.errInfo?.details) {
    reportValidationError(collectionName, rowNumber, error.errInfo.details)
  }
  results.errors.push({ row: rowNumber, error: error.message })
  await quarantineRow(db, run, {
    entity: collectionName,
    sheetName: actualSheetName,
    rowNumber,
    reason: error.errInfo?.details
      ? QUARANTINE_REASONS.VALIDATION_FAILED
      : QUARANTINE_REASONS.DB_ERROR,
    error,
    row,
    transformed: document
  })
  results.skipped++
}

async function processImportRow({
  db,
  collection,
  entityConfig,
  actualSheetName,
  verbose,
  run,
  row,
  rowNumber,
  lastId,
  results
}) {
  const { collectionName, transform, uniqueKey, generateId } = entityConfig
  let document = null

  try {
    document = transform(row)
    if (document === null) {
      reportSkippedTestRecord(rowNumber)
      results.skipped++
      return null
    }

    const previous = await findPreviousRecord(collection, entityConfig, row)
    const newId = generateId && !previous ? generateId({ lastId, row }) : null
    if (previous) {
      document[uniqueKey] = previous[uniqueKey]
    }
    if (!previous && newId) {
      document[uniqueKey] = newId
    }

    if (!document[uniqueKey]) {
      await quarantineMissingKey({
        db,
        run,
        collectionName,
        actualSheetName,
        rowNumber,
        row,
        document,
        uniqueKey,
        results
      })
      return null
    }

    await upsertDocument(db, collection, entityConfig, row, document, results)
    if (verbose) {
      reportImportedRow(rowNumber, document[uniqueKey])
    }
    return newId
  } catch (error) {
    await handleRowError({
      db,
      run,
      collectionName,
      actualSheetName,
      rowNumber,
      row,
      document,
      error,
      results
    })
    return null
  }
}

async function importEntity(
  db,
  filePath,
  entityConfig,
  sheetName,
  verbose,
  run
) {
  const { collectionName } = entityConfig
  const actualSheetName = sheetName || entityConfig.defaultSheetName
  const results = createImportResults(collectionName)

  const rows = await readSheetRows(filePath, actualSheetName)
  if (entityConfig.compareRows) {
    rows.sort((a, b) => entityConfig.compareRows(a.row, b.row))
  }
  results.rowsRead = rows.length

  const { rerunKeyField, rerunKeyColumn } = entityConfig
  if (rerunKeyField) {
    assertUniqueColumn(rows, rerunKeyColumn)
  }
  if (verbose) {
    reportSheetRows(collectionName, rows.length, actualSheetName)
  }

  const collection = db.collection(collectionName)
  let lastId = await getLastId(collection, entityConfig)

  for (const { row, rowNumber } of rows) {
    const newId = await processImportRow({
      db,
      collection,
      entityConfig,
      actualSheetName,
      verbose,
      run,
      row,
      rowNumber,
      lastId,
      results
    })
    if (newId) {
      lastId = newId
    }
  }

  return results
}

/**
 * Rows that cannot be loaded are written to MigrationQuarantine and a run
 * summary to MigrationRuns (see migration-quarantine.js).
 * @param {Object} db - MongoDB database instance
 * @param {string} filePath - Path to the .xlsx file
 * @param {Array<{type: string, sheetName?: string}>} entities
 * @param {{verbose?: boolean, mode?: string, sourceFile?: string}} options
 */
export async function importFromExcel(db, filePath, entities, options = {}) {
  const { verbose = false, mode = 'run', sourceFile = filePath } = options
  const allResults = []
  resetMigrationIssues()
  const run = await startRun(db, { sourceFile, mode })
  for (const { type, sheetName } of entities) {
    const entityConfig = ENTITY_CONFIG[type]

    if (!entityConfig) {
      allResults.push({
        entity: type,
        inserted: 0,
        updated: 0,
        skipped: 0,
        errors: [{ error: `Unknown entity type: ${type}` }]
      })
      continue
    }

    try {
      allResults.push(
        await importEntity(db, filePath, entityConfig, sheetName, verbose, run)
      )
    } catch (error) {
      allResults.push({
        entity: entityConfig.collectionName,
        inserted: 0,
        updated: 0,
        skipped: 0,
        errors: [{ error: error.message }]
      })
    }
  }

  printMigrationIssueSummary()
  await finishRun(db, run, allResults)

  // TEMPORARY (dry-run feedback): remove with migration-feedback.js
  if (entities.some(({ type }) => type === 'appliances')) {
    const { defaultSheetName } = ENTITY_CONFIG.appliances
    printMappingReport(
      await readSheetRows(filePath, defaultSheetName),
      ENTITY_CONFIG.appliances
    )
  }

  return allResults
}
