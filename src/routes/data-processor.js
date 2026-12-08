/**
 * Data Processor Route
 * HTTP endpoint for file retrieval and processing
 */

import Boom from '@hapi/boom'
import { config } from '#src/config.js'
import { createLogger } from '#src/common/helpers/logging/logger.js'
import {
  fetchFileFromS3,
  processFile,
  processAndMigrateFile,
  DataProcessorError
} from '#src/services/data-processor-service.js'
import { MigrationError } from '#src/services/migration-service.js'
import { S3BackendError } from '#src/services/s3-service.js'

const logger = createLogger()

/**
 * Retrieve and process a file from S3
 */
export async function handleProcessFile(request, h) {
  const fileName = request.query.fileName || 'example.csv'
  const bucketName = config.get('cdpUploader.s3Bucket')
  const requestId = request.headers['x-cdp-request-id'] || 'unknown'

  logger.info(
    `[Route.processFile] ✓ Request received - ID: ${requestId}, File: ${fileName}, Bucket: ${bucketName}`
  )

  try {
    logger.debug(
      `[Route.processFile] [${requestId}] Validating request parameters...`
    )

    if (!fileName || fileName.trim() === '') {
      logger.warn(
        `[Route.processFile] [${requestId}] Invalid fileName provided`
      )
      return Boom.badRequest('fileName parameter is required')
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

    // Process file (TODO: implement actual processing)
    const result = await processFile(fileBuffer)

    logger.info(
      `[Route.processFile] [${requestId}] ✓ Processing succeeded - File: ${fileName}, Result: ${JSON.stringify(result)}`
    )

    return h
      .response({
        success: true,
        fileName,
        result,
        requestId
      })
      .code(200)
  } catch (error) {
    if (error instanceof S3BackendError) {
      logger.error(
        `[Route.processFile] [${requestId}] ✗ S3 Backend Error - File: ${fileName}, Message: ${error.message}`
      )
      return Boom.badGateway('S3 service is currently unavailable')
    }

    if (error instanceof DataProcessorError) {
      logger.error(
        `[Route.processFile] [${requestId}] ✗ Data Processor Error - File: ${fileName}, Message: ${error.message}`
      )
      return Boom.badGateway('Data processor service is currently unavailable')
    }

    logger.error(
      `[Route.processFile] [${requestId}] ✗ Unexpected error - File: ${fileName}, Error: ${error.message}`,
      error
    )
    throw error
  }
}

/**
 * Retrieve, process, and migrate a file from S3
 */
export async function handleProcessAndMigrateFile(request, h) {
  const fileName = request.query.fileName || 'example.xlsx'
  const bucketName = config.get('cdpUploader.s3Bucket')
  const requestId = request.headers['x-cdp-request-id'] || 'unknown'
  const entityType = request.query.entityType || 'both'
  const verbose = request.query.verbose === 'true' || false

  logger.info(
    `[Route.processAndMigrateFile] ✓ Request received - ID: ${requestId}, File: ${fileName}, Type: ${entityType}`
  )

  try {
    logger.debug(
      `[Route.processAndMigrateFile] [${requestId}] Validating request parameters...`
    )

    if (!fileName || fileName.trim() === '') {
      logger.warn(
        `[Route.processAndMigrateFile] [${requestId}] Invalid fileName provided`
      )
      return Boom.badRequest('fileName parameter is required')
    }

    // Validate entity type
    const validTypes = ['appliances', 'fuels', 'both']
    if (!validTypes.includes(entityType)) {
      logger.warn(
        `[Route.processAndMigrateFile] [${requestId}] Invalid entityType: ${entityType}`
      )
      return Boom.badRequest(
        `entityType must be one of: ${validTypes.join(', ')}`
      )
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
      enableMigration: true,
      entityType,
      verbose
    })

    logger.info(
      `[Route.processAndMigrateFile] [${requestId}] ✓ Processing and migration succeeded - File: ${fileName}`
    )

    return h
      .response({
        success: true,
        fileName,
        entityType,
        processResult: result.processResult,
        migrationResult: result.migrationResult,
        requestId
      })
      .code(200)
  } catch (error) {
    if (error instanceof S3BackendError) {
      logger.error(
        `[Route.processAndMigrateFile] [${requestId}] ✗ S3 Backend Error - File: ${fileName}, Message: ${error.message}`
      )
      return Boom.badGateway('S3 service is currently unavailable')
    }

    if (error instanceof MigrationError) {
      logger.error(
        `[Route.processAndMigrateFile] [${requestId}] ✗ Migration Error - File: ${fileName}, Message: ${error.message}`
      )
      return Boom.badGateway('Migration service is currently unavailable')
    }

    if (error instanceof DataProcessorError) {
      logger.error(
        `[Route.processAndMigrateFile] [${requestId}] ✗ Data Processor Error - File: ${fileName}, Message: ${error.message}`
      )
      return Boom.badGateway('Data processor service is currently unavailable')
    }

    logger.error(
      `[Route.processAndMigrateFile] [${requestId}] ✗ Unexpected error - File: ${fileName}, Error: ${error.message}`,
      error
    )
    throw error
  }
}

export const dataProcessorRoutes = [
  {
    method: 'GET',
    path: '/process-file',
    options: {
      tags: ['api', 'data-processor'],
      description: 'Retrieve a file from S3 and process it',
      auth: false
    },
    handler: handleProcessFile
  },
  {
    method: 'GET',
    path: '/process-and-migrate',
    options: {
      tags: ['api', 'data-processor', 'migration'],
      description:
        'Retrieve a file from S3, process it, and migrate records to database',
      auth: false
    },
    handler: handleProcessAndMigrateFile
  }
]
