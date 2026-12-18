/**
 * Migration Service
 * Handles file-to-database migration orchestration for S3-retrieved files
 * Integrates with existing excel-importer.js and MongoDB connection
 */

import { MongoClient } from 'mongodb'
import { config } from '#src/config.js'
import { importFromExcel } from '#src/migrations/excel-importer.js'
import { ENTITY_TYPES } from '#src/common/helpers/entity-config.js'
import { createLogger } from '#src/common/helpers/logging/logger.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const logger = createLogger()

export class MigrationError extends Error {
  constructor(message, { status, cause } = {}) {
    super(message)
    this.name = 'MigrationError'
    this.status = status ?? null
    if (cause) {
      this.cause = cause
    }
  }
}

/**
 * Migrate records from file to database
 * @param {Buffer} fileBuffer - File contents (Excel or CSV)
 * @param {string} fileName - Original file name (for type detection)
 * @param {string} entityType - Entity type to import ('appliances', 'fuels', 'both')
 * @param {boolean} verbose - Enable verbose logging
 * @returns {Promise<object>} - Migration results with counts and errors
 */
export async function migrateFileToDatabase(
  fileBuffer,
  fileName,
  entityType = 'both',
  verbose = false
) {
  logger.info(
    `[MigrationService.migrateFileToDatabase] Starting migration - File: ${fileName}, Type: ${entityType}, Verbose: ${verbose}`
  )

  let mongoClient
  let tempFilePath

  try {
    validateMigrationInput(fileBuffer, fileName, entityType)
    tempFilePath = await writeTemporaryFile(fileBuffer, fileName)

    const dbContext = await connectToDatabase()
    mongoClient = dbContext.mongoClient
    const types = getEntityTypes(entityType)

    logger.info(
      `[MigrationService.migrateFileToDatabase] Entities to import: ${types.join(', ')}`
    )

    const results = await importFromExcel(
      dbContext.db,
      tempFilePath,
      types.map((type) => ({ type })),
      { verbose }
    )

    const summary = summarizeMigrationResults(results)

    logger.info(
      `[MigrationService.migrateFileToDatabase] Summary - Inserted: ${summary.totalInserted}, Updated: ${summary.totalUpdated}, Skipped: ${summary.totalSkipped}, Errors: ${summary.totalErrors}`
    )

    return {
      success: true,
      fileName,
      entityType,
      timestamp: new Date().toISOString(),
      results,
      summary
    }
  } catch (error) {
    if (error instanceof MigrationError) {
      throw error
    }

    logger.error(
      `[MigrationService.migrateFileToDatabase] ✗ Migration failed - ${error.message}`,
      error
    )

    throw new MigrationError(`Migration failed: ${error.message}`, {
      cause: error
    })
  } finally {
    await closeDatabaseConnection(mongoClient)
    await cleanupTemporaryFile(tempFilePath)
  }
}

function validateMigrationInput(fileBuffer, fileName, entityType) {
  logger.debug(
    '[MigrationService.migrateFileToDatabase] Validating migration parameters'
  )

  if (!fileBuffer || fileBuffer.length === 0) {
    throw new MigrationError('File buffer is empty', { status: 400 })
  }

  if (!fileName || fileName.trim() === '') {
    throw new MigrationError('File name is required', { status: 400 })
  }

  const validTypes = [...Object.values(ENTITY_TYPES), 'both']
  if (!validTypes.includes(entityType)) {
    throw new MigrationError(
      `Invalid entity type: ${entityType}. Must be one of: ${validTypes.join(', ')}`,
      { status: 400 }
    )
  }

  logger.debug('[MigrationService.migrateFileToDatabase] ✓ Validation passed')
}

async function writeTemporaryFile(fileBuffer, fileName) {
  const tempFilePath = path.join(
    os.tmpdir(),
    `migration-${Date.now()}-${path.basename(fileName)}`
  )

  await fs.promises.writeFile(tempFilePath, fileBuffer)
  logger.debug(
    `[MigrationService.migrateFileToDatabase] ✓ File written to: ${tempFilePath}`
  )

  return tempFilePath
}

async function connectToDatabase() {
  const mongoUrl = config.get('mongo.mongoUrl')
  const dbName = config.get('mongo.databaseName')
  const mongoClient = await MongoClient.connect(mongoUrl)
  const db = mongoClient.db(dbName)

  logger.info(
    `[MigrationService.migrateFileToDatabase] ✓ Connected to MongoDB - Database: ${dbName}`
  )

  return { mongoClient, db }
}

function getEntityTypes(entityType) {
  return entityType === 'both' ? Object.values(ENTITY_TYPES) : [entityType]
}

async function closeDatabaseConnection(mongoClient) {
  if (!mongoClient) {
    return
  }

  logger.debug(
    '[MigrationService.migrateFileToDatabase] Closing MongoDB connection'
  )
  await mongoClient.close()
  logger.debug(
    '[MigrationService.migrateFileToDatabase] ✓ MongoDB connection closed'
  )
}

async function cleanupTemporaryFile(tempFilePath) {
  if (!tempFilePath) {
    return
  }

  try {
    await fs.promises.unlink(tempFilePath)
    logger.debug(
      '[MigrationService.migrateFileToDatabase] ✓ Temporary file cleaned up'
    )
  } catch (error) {
    logger.warn(
      `[MigrationService.migrateFileToDatabase] Warning: Failed to cleanup temp file: ${error.message}`
    )
  }
}

/**
 * Summarize migration results across all entity types
 * @param {Array} results - Array of result objects from importFromExcel
 * @returns {object} - Aggregated summary
 */
function summarizeMigrationResults(results) {
  const entityResults = results.map(summarizeEntityResult)

  return entityResults.reduce(
    (summary, result) => ({
      ...summary,
      totalInserted: summary.totalInserted + result.inserted,
      totalUpdated: summary.totalUpdated + result.updated,
      totalSkipped: summary.totalSkipped + result.skipped,
      totalErrors: summary.totalErrors + result.errors
    }),
    {
      totalInserted: 0,
      totalUpdated: 0,
      totalSkipped: 0,
      totalErrors: 0,
      entityResults
    }
  )
}

function summarizeEntityResult(result) {
  const inserted = result.inserted ?? 0
  const updated = result.updated ?? 0
  const skipped = result.skipped ?? 0
  const errorCount = result.errors?.length ?? 0

  return {
    entity: result.entity,
    inserted,
    updated,
    skipped,
    errors: errorCount,
    actionsCreated: result.actionsCreated ?? 0
  }
}
