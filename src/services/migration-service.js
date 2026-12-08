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

  let mongoClient = null
  let tempFilePath = null

  try {
    // Step 1: Validate inputs
    logger.debug(
      `[MigrationService.migrateFileToDatabase] Validating migration parameters`
    )

    if (!fileBuffer || fileBuffer.length === 0) {
      throw new MigrationError('File buffer is empty', { status: 400 })
    }

    if (!fileName || fileName.trim() === '') {
      throw new MigrationError('File name is required', { status: 400 })
    }

    // Validate entity type
    const validTypes = [...Object.values(ENTITY_TYPES), 'both']
    if (!validTypes.includes(entityType)) {
      throw new MigrationError(
        `Invalid entity type: ${entityType}. Must be one of: ${validTypes.join(', ')}`,
        { status: 400 }
      )
    }

    logger.debug(
      `[MigrationService.migrateFileToDatabase] ✓ Validation passed`
    )

    // Step 2: Save file buffer to temporary location
    logger.debug(
      `[MigrationService.migrateFileToDatabase] Writing file buffer to temporary location`
    )

    const fs = await import('fs').then((m) => m.default)
    const path = await import('path').then((m) => m.default)
    const os = await import('os').then((m) => m.default)

    tempFilePath = path.join(os.tmpdir(), `migration-${Date.now()}-${fileName}`)
    await fs.promises.writeFile(tempFilePath, fileBuffer)

    logger.debug(
      `[MigrationService.migrateFileToDatabase] ✓ File written to: ${tempFilePath}`
    )

    // Step 3: Connect to MongoDB
    logger.debug(
      `[MigrationService.migrateFileToDatabase] Connecting to MongoDB`
    )

    const mongoUrl = config.get('mongo.mongoUrl')
    const dbName = config.get('mongo.databaseName')

    mongoClient = await MongoClient.connect(mongoUrl)
    const db = mongoClient.db(dbName)

    logger.info(
      `[MigrationService.migrateFileToDatabase] ✓ Connected to MongoDB - Database: ${dbName}`
    )

    // Step 4: Determine entity types to import
    logger.debug(
      `[MigrationService.migrateFileToDatabase] Determining entity types: ${entityType}`
    )

    const types =
      entityType === 'both' ? Object.values(ENTITY_TYPES) : [entityType]
    const entities = types.map((t) => ({ type: t }))

    logger.info(
      `[MigrationService.migrateFileToDatabase] Entities to import: ${types.join(', ')}`
    )

    // Step 5: Run migration
    logger.info(
      `[MigrationService.migrateFileToDatabase] Executing migration from file: ${fileName}`
    )

    const results = await importFromExcel(db, tempFilePath, entities, {
      verbose
    })

    logger.info(
      `[MigrationService.migrateFileToDatabase] ✓ Migration completed`
    )

    // Step 6: Summarize results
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
    logger.error(
      `[MigrationService.migrateFileToDatabase] ✗ Migration failed - ${error.message}`,
      error
    )

    throw new MigrationError(`Migration failed: ${error.message}`, {
      cause: error
    })
  } finally {
    // Step 7: Cleanup
    if (mongoClient) {
      logger.debug(
        `[MigrationService.migrateFileToDatabase] Closing MongoDB connection`
      )
      await mongoClient.close()
      logger.debug(
        `[MigrationService.migrateFileToDatabase] ✓ MongoDB connection closed`
      )
    }

    if (tempFilePath) {
      try {
        const fs = await import('fs').then((m) => m.default)
        await fs.promises.unlink(tempFilePath)
        logger.debug(
          `[MigrationService.migrateFileToDatabase] ✓ Temporary file cleaned up`
        )
      } catch (error) {
        logger.warn(
          `[MigrationService.migrateFileToDatabase] Warning: Failed to cleanup temp file: ${error.message}`
        )
      }
    }
  }
}

/**
 * Summarize migration results across all entity types
 * @param {Array} results - Array of result objects from importFromExcel
 * @returns {object} - Aggregated summary
 */
function summarizeMigrationResults(results) {
  const summary = {
    totalInserted: 0,
    totalUpdated: 0,
    totalSkipped: 0,
    totalErrors: 0,
    entityResults: []
  }

  for (const result of results) {
    summary.totalInserted += result.inserted ?? 0
    summary.totalUpdated += result.updated ?? 0
    summary.totalSkipped += result.skipped ?? 0
    summary.totalErrors += (result.errors?.length ?? 0)

    summary.entityResults.push({
      entity: result.entity,
      inserted: result.inserted ?? 0,
      updated: result.updated ?? 0,
      skipped: result.skipped ?? 0,
      errors: result.errors?.length ?? 0,
      actionsCreated: result.actionsCreated ?? 0
    })
  }

  return summary
}

/**
 * Check if automatic migration is enabled
 * @returns {boolean}
 */
export function isMigrationEnabled() {
  return config.get('aws.s3.retrieval.migrationEnabled')
}

/**
 * Get default entity type for auto-migration
 * @returns {string}
 */
export function getDefaultMigrationType() {
  return config.get('aws.s3.retrieval.defaultMigrationType')
}
