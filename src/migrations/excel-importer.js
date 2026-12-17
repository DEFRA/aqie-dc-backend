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

async function importEntity(
  db,
  filePath,
  entityConfig,
  sheetName,
  verbose,
  run
) {
  const { collectionName, transform, uniqueKey } = entityConfig
  const actualSheetName = sheetName || entityConfig.defaultSheetName
  const results = {
    entity: collectionName,
    inserted: 0,
    updated: 0,
    skipped: 0,
    rowsRead: 0,
    actionsCreated: 0,
    errors: []
  }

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

  // Same scheme as the create flow: next id continues from the last stored one
  const { generateId, idPattern } = entityConfig
  let lastId = null
  if (generateId) {
    const last = await collection.findOne(
      { [uniqueKey]: { $regex: idPattern } },
      { sort: { _id: -1 }, projection: { [uniqueKey]: 1 } }
    )
    lastId = last?.[uniqueKey] ?? null
  }

  for (const { row, rowNumber } of rows) {
    let document = null
    try {
      document = transform(row)

      if (document === null) {
        reportSkippedTestRecord(rowNumber)
        results.skipped++
        continue
      }

      // A record already imported with this rerun key keeps its id so the rerun updates it
      const rerunKeyValue = rerunKeyField
        ? String(row[rerunKeyColumn] ?? '').trim()
        : ''
      const previous = rerunKeyValue
        ? await collection.findOne(
            { [rerunKeyField]: rerunKeyValue },
            { projection: { [uniqueKey]: 1 } }
          )
        : null

      // Appliances use lastId to continue the sequence; fuels derive the id from the row
      const newId = generateId && !previous ? generateId({ lastId, row }) : null
      if (previous) {
        document[uniqueKey] = previous[uniqueKey]
      } else if (newId) {
        document[uniqueKey] = newId
      }

      if (!document[uniqueKey]) {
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
        continue
      }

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

      // On a rerun the item's migrated actions are replaced so sheet edits are reflected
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

      if (newId) {
        lastId = newId
      }
      if (verbose) {
        reportImportedRow(rowNumber, document[uniqueKey])
      }
    } catch (error) {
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
