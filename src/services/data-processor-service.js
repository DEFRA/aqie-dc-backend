/**
 * Data Processor Service
 * Handles business logic for file retrieval and processing orchestration
 */

import { getFileFromS3, S3BackendError } from './s3-service.js'
import {
  migrateFileToDatabase,
  MigrationError
} from './migration-service.js'
import { createLogger } from '#src/common/helpers/logging/logger.js'

const logger = createLogger()

export class DataProcessorError extends Error {
  constructor(message, { status, cause } = {}) {
    super(message)
    this.name = 'DataProcessorError'
    this.status = status ?? null
    if (cause) {
      this.cause = cause
    }
  }
}

/**
 * Fetch file from S3
 * @param {string} bucketName - S3 bucket name
 * @param {string} fileName - Filename (e.g., 'example.csv')
 * @returns {Promise<Buffer>} - File contents
 */
export async function fetchFileFromS3(bucketName, fileName) {
  logger.info(
    `[DataProcessorService.fetchFileFromS3] Starting file fetch - Bucket: ${bucketName}, File: ${fileName}`
  )

  try {
    logger.debug(
      `[DataProcessorService.fetchFileFromS3] Calling S3 service to retrieve ${fileName}...`
    )

    const fileBuffer = await getFileFromS3(bucketName, fileName)

    logger.info(
      `[DataProcessorService.fetchFileFromS3] ✓ Successfully retrieved ${fileName} (${fileBuffer.length} bytes)`
    )
    return fileBuffer
  } catch (error) {
    if (error instanceof S3BackendError) {
      logger.error(
        `[DataProcessorService.fetchFileFromS3] ✗ S3 Backend Error: ${error.message}`
      )
      throw error
    }
    logger.error(
      `[DataProcessorService.fetchFileFromS3] ✗ Failed to fetch ${fileName} - ${error.message}`,
      error
    )
    throw new DataProcessorError(
      `Failed to fetch file: ${error.message}`,
      { cause: error }
    )
  }
}

/**
 * Process file (placeholder for future script)
 * @param {Buffer} fileBuffer - File contents
 * @returns {Promise<object>} - Processed data
 */
export async function processFile(fileBuffer) {
  logger.info(
    `[DataProcessorService.processFile] Starting file processing - File size: ${fileBuffer.length} bytes`
  )

  try {
    logger.debug(
      `[DataProcessorService.processFile] File processing script - TODO: Implement CSV parsing`
    )

    // For now, just return the file info
    const result = {
      size: fileBuffer.length,
      status: 'retrieved',
      nextStep: 'run processing script',
      timestamp: new Date().toISOString()
    }

    logger.info(
      `[DataProcessorService.processFile] ✓ File processing completed (placeholder)`
    )
    return result
  } catch (error) {
    logger.error(
      `[DataProcessorService.processFile] ✗ File processing failed - ${error.message}`,
      error
    )
    throw new DataProcessorError(
      `Failed to process file: ${error.message}`,
      { cause: error }
    )
  }
}

/**
 * Migrate file to database
 * @param {Buffer} fileBuffer - File contents
 * @param {string} fileName - Original file name
 * @param {string} entityType - Entity type ('appliances', 'fuels', 'both')
 * @param {boolean} verbose - Enable verbose logging
 * @returns {Promise<object>} - Migration result with counts and details
 */
export async function migrateFile(
  fileBuffer,
  fileName,
  entityType = 'both',
  verbose = false
) {
  logger.info(
    `[DataProcessorService.migrateFile] Starting migration - File: ${fileName}, Type: ${entityType}`
  )

  try {
    const result = await migrateFileToDatabase(
      fileBuffer,
      fileName,
      entityType,
      verbose
    )

    logger.info(
      `[DataProcessorService.migrateFile] ✓ Migration succeeded - Inserted: ${result.summary.totalInserted}, Updated: ${result.summary.totalUpdated}`
    )

    return result
  } catch (error) {
    if (error instanceof MigrationError) {
      logger.error(
        `[DataProcessorService.migrateFile] ✗ Migration Error: ${error.message}`
      )
      throw error
    }
    logger.error(
      `[DataProcessorService.migrateFile] ✗ Migration failed - ${error.message}`,
      error
    )
    throw new DataProcessorError(
      `Failed to migrate file: ${error.message}`,
      { cause: error }
    )
  }
}

/**
 * Process and optionally migrate file from S3
 * @param {Buffer} fileBuffer - File contents
 * @param {string} fileName - Original file name
 * @param {object} options - Processing options
 * @returns {Promise<object>} - Processing result with optional migration details
 */
export async function processAndMigrateFile(
  fileBuffer,
  fileName,
  options = {}
) {
  logger.info(
    `[DataProcessorService.processAndMigrateFile] Starting processing and migration - File: ${fileName}`
  )

  try {
    const { enableMigration, entityType = 'both', verbose = false } = options

    // Step 1: Process file
    logger.debug(
      `[DataProcessorService.processAndMigrateFile] Processing file: ${fileName}`
    )
    const processResult = await processFile(fileBuffer)

    // Step 2: Optionally migrate
    let migrationResult = null
    if (enableMigration) {
      logger.debug(
        `[DataProcessorService.processAndMigrateFile] Migration enabled, starting migration`
      )
      migrationResult = await migrateFile(
        fileBuffer,
        fileName,
        entityType,
        verbose
      )
    } else {
      logger.debug(
        `[DataProcessorService.processAndMigrateFile] Migration disabled (use enableMigration flag to enable)`
      )
    }

    logger.info(
      `[DataProcessorService.processAndMigrateFile] ✓ Processing and migration completed`
    )

    return {
      processResult,
      migrationResult,
      migrationEnabled: enableMigration ?? false
    }
  } catch (error) {
    logger.error(
      `[DataProcessorService.processAndMigrateFile] ✗ Failed - ${error.message}`,
      error
    )
    throw error
  }
}
