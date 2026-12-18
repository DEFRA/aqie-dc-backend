/**
 * Data Processor Route
 * HTTP endpoint for file retrieval and processing
 */

import Boom from '@hapi/boom'
import { config } from '#src/config.js'
import { statusCodes } from '#src/common/constants/status-codes.js'
import { createLogger } from '#src/common/helpers/logging/logger.js'
import {
  fetchFileFromS3,
  processFile,
  processAndMigrateFile,
  DataProcessorError
} from '#src/services/data-processor-service.js'
import { MigrationError } from '#src/services/migration-service.js'
import { S3BackendError } from '#src/services/s3-service.js'
import { requireApiKey } from '#src/common/helpers/require-api-key.js'

const logger = createLogger()
const MIGRATION_ENTITY_TYPES = ['appliances', 'fuels', 'both']

function validateMigrationRequest(fileName, entityType) {
  if (!fileName || fileName.trim() === '') {
    return Boom.badRequest('Migration file is not configured')
  }

  if (!MIGRATION_ENTITY_TYPES.includes(entityType)) {
    return Boom.badRequest(
      `entityType must be one of: ${MIGRATION_ENTITY_TYPES.join(', ')}`
    )
  }

  return null
}

function handleProcessAndMigrateError(error, requestId) {
  if (error instanceof S3BackendError) {
    logger.error(
      `[Route.processAndMigrateFile] [${requestId}] ✗ S3 Backend Error - Message: ${error.message}`
    )
    return Boom.badGateway('S3 service is currently unavailable')
  }

  if (error instanceof MigrationError) {
    logger.error(
      `[Route.processAndMigrateFile] [${requestId}] ✗ Migration Error - Message: ${error.message}`
    )
    return Boom.badGateway('Migration service is currently unavailable')
  }

  if (error instanceof DataProcessorError) {
    logger.error(
      `[Route.processAndMigrateFile] [${requestId}] ✗ Data Processor Error - Message: ${error.message}`
    )
    return Boom.badGateway('Data processor service is currently unavailable')
  }

  logger.error(
    `[Route.processAndMigrateFile] [${requestId}] ✗ Unexpected error - Error: ${error.message}`,
    error
  )
  throw error
}

/**
 * Retrieve and process a file from S3
 */
export async function handleProcessFile(request, h) {
  const fileName = config.get('migration.fileName')
  const bucketName = config.get('aws.s3.bucket')
  const requestId = request.headers['x-cdp-request-id'] || 'unknown'

  logger.info(
    `[Route.processFile] ✓ Request received - ID: ${requestId}, Bucket: ${bucketName}`
  )

  try {
    logger.debug(
      `[Route.processFile] [${requestId}] Validating request parameters...`
    )

    if (!fileName || fileName.trim() === '') {
      logger.warn(
        `[Route.processFile] [${requestId}] Migration file name is not configured`
      )
      return Boom.badRequest('Migration file is not configured')
    }

    logger.debug(
      `[Route.processFile] [${requestId}] ✓ Request validation passed`
    )

    // Fetch from S3
    logger.info(
      `[Route.processFile] [${requestId}] Calling data processor service...`
    )
    const fileBuffer = await fetchFileFromS3(bucketName, fileName)

    logger.debug(
      `[Route.processFile] [${requestId}] File buffer received (${fileBuffer.length} bytes), starting processing...`
    )

    const result = await processFile(fileBuffer)

    logger.info(
      `[Route.processFile] [${requestId}] ✓ Processing succeeded - Result: ${JSON.stringify(result)}`
    )

    return h
      .response({
        success: true,
        result,
        requestId
      })
      .code(statusCodes.ok)
  } catch (error) {
    if (error instanceof S3BackendError) {
      logger.error(
        `[Route.processFile] [${requestId}] ✗ S3 Backend Error - Message: ${error.message}`
      )
      return Boom.badGateway('S3 service is currently unavailable')
    }

    if (error instanceof DataProcessorError) {
      logger.error(
        `[Route.processFile] [${requestId}] ✗ Data Processor Error - Message: ${error.message}`
      )
      return Boom.badGateway('Data processor service is currently unavailable')
    }

    logger.error(
      `[Route.processFile] [${requestId}] ✗ Unexpected error - Error: ${error.message}`,
      error
    )
    throw error
  }
}

/**
 * Retrieve, process, and migrate a file from S3
 */
export async function handleProcessAndMigrateFile(request, h) {
  // The source file name is a secret supplied via MIGRATION_FILE_NAME; never log or return it
  const fileName = config.get('migration.fileName')
  const bucketName = config.get('aws.s3.bucket')
  const requestId = request.headers['x-cdp-request-id'] || 'unknown'
  const entityType =
    request.query.entityType || config.get('migration.defaultType')
  const verbose = request.query.verbose === 'true' || false

  logger.info(
    `[Route.processAndMigrateFile] ✓ Request received - ID: ${requestId}, Type: ${entityType}`
  )

  try {
    logger.debug(
      `[Route.processAndMigrateFile] [${requestId}] Validating request parameters...`
    )

    const validationError = validateMigrationRequest(fileName, entityType)
    if (validationError) {
      logger.warn(
        `[Route.processAndMigrateFile] [${requestId}] ${validationError.output.payload.message}`
      )
      return validationError
    }

    logger.debug(
      `[Route.processAndMigrateFile] [${requestId}] ✓ Request validation passed`
    )

    // Fetch from S3
    logger.info(
      `[Route.processAndMigrateFile] [${requestId}] Retrieving file from S3...`
    )
    const fileBuffer = await fetchFileFromS3(bucketName, fileName)

    logger.debug(
      `[Route.processAndMigrateFile] [${requestId}] File buffer received (${fileBuffer.length} bytes), starting processing and migration...`
    )

    // Process and migrate file
    const result = await processAndMigrateFile(fileBuffer, fileName, {
      enableMigration: config.get('migration.enabled'),
      entityType,
      verbose
    })

    logger.info(
      `[Route.processAndMigrateFile] [${requestId}] ✓ Processing and migration succeeded`
    )

    return h
      .response({
        success: true,
        entityType,
        processResult: result.processResult,
        migrationResult: result.migrationResult,
        requestId
      })
      .code(statusCodes.ok)
  } catch (error) {
    return handleProcessAndMigrateError(error, requestId)
  }
}

export const dataProcessorRoutes = [
  {
    method: 'GET',
    path: '/process-file',
    options: {
      tags: ['api', 'data-processor'],
      description: 'Retrieve a file from S3 and process it',
      pre: [{ method: requireApiKey }]
    },
    handler: handleProcessFile
  },
  {
    method: 'POST',
    path: '/process-and-migrate',
    options: {
      tags: ['api', 'data-processor', 'migration'],
      description:
        'Retrieve a file from S3, process it, and migrate records to database',
      pre: [{ method: requireApiKey }]
    },
    handler: handleProcessAndMigrateFile
  }
]
