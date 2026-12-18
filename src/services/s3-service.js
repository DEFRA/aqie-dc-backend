/**
 * S3 Service
 * Handles low-level AWS S3 operations and file retrieval
 */

import {
  S3Client,
  GetObjectCommand,
  HeadObjectCommand
} from '@aws-sdk/client-s3'
import { config } from '#src/config.js'
import { createLogger } from '#src/common/helpers/logging/logger.js'

const logger = createLogger()

export class S3BackendError extends Error {
  constructor(message, { status, cause } = {}) {
    super(message)
    this.name = 'S3BackendError'
    this.status = status ?? null
    if (cause) {
      this.cause = cause
    }
  }
}

// Initialize S3 Client (uses IAM Task Role automatically)
const s3Client = new S3Client({
  region: config.get('aws.region')
})

logger.info(
  `[S3Service] Initialized S3 client with region: ${config.get('aws.region')}`
)

/**
 * Retrieve a file from S3 bucket
 * @param {string} bucketName - S3 bucket name
 * @param {string} fileName - Filename to retrieve (e.g., 'example.csv')
 * @returns {Promise<Buffer>} - File contents as buffer
 */
export const getFileFromS3 = async (bucketName, fileName) => {
  logger.info(
    `[S3Service.getFileFromS3] Starting file retrieval - Bucket: ${bucketName}, File: ${fileName}`
  )

  try {
    logger.debug(
      `[S3Service.getFileFromS3] Creating GetObjectCommand for ${fileName}`
    )

    const command = new GetObjectCommand({
      Bucket: bucketName,
      Key: fileName
    })

    logger.debug(`[S3Service.getFileFromS3] Sending command to S3 client...`)
    const response = await s3Client.send(command)

    logger.debug(
      `[S3Service.getFileFromS3] Response received - Converting stream to buffer`
    )

    // Convert stream to buffer
    const chunks = []
    for await (const chunk of response.Body) {
      chunks.push(chunk)
      logger.debug(
        `[S3Service.getFileFromS3] Received chunk of size: ${chunk.length}`
      )
    }

    const fileBuffer = Buffer.concat(chunks)
    logger.info(
      `[S3Service.getFileFromS3] ✓ Successfully retrieved ${fileName} from S3 (size: ${fileBuffer.length} bytes)`
    )

    return fileBuffer
  } catch (error) {
    logger.error(
      `[S3Service.getFileFromS3] ✗ Failed to retrieve ${fileName} from S3 - Error: ${error.message}`,
      error
    )
    throw new S3BackendError(
      `Failed to retrieve file from S3: ${error.message}`,
      { cause: error }
    )
  }
}

/**
 * Check if file exists in S3
 * @param {string} bucketName - S3 bucket name
 * @param {string} fileName - Filename to check
 * @returns {Promise<boolean>}
 */
export const fileExistsInS3 = async (bucketName, fileName) => {
  logger.info(
    `[S3Service.fileExistsInS3] Checking if file exists - Bucket: ${bucketName}, File: ${fileName}`
  )

  try {
    logger.debug(
      `[S3Service.fileExistsInS3] Creating HeadObjectCommand for ${fileName}`
    )

    const command = new HeadObjectCommand({
      Bucket: bucketName,
      Key: fileName
    })

    logger.debug(`[S3Service.fileExistsInS3] Sending HEAD command to S3...`)
    await s3Client.send(command)

    logger.info(`[S3Service.fileExistsInS3] ✓ File exists: ${fileName}`)
    return true
  } catch (error) {
    if (error.name === 'NotFound') {
      logger.info(`[S3Service.fileExistsInS3] ✓ File not found: ${fileName}`)
      return false
    }
    logger.error(
      `[S3Service.fileExistsInS3] ✗ Error checking file existence - ${error.message}`,
      error
    )
    throw new S3BackendError(`Failed to check file in S3: ${error.message}`, {
      cause: error
    })
  }
}
