import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { config } from '#src/config.js'
import { handleProcessAndMigrateFile } from './data-processor.js'
import * as dataProcessorService from '#src/services/data-processor-service.js'
import { MigrationError } from '#src/services/migration-service.js'
import { S3BackendError } from '#src/services/s3-service.js'

describe('handleProcessAndMigrateFile', () => {
  let request
  let h

  beforeEach(() => {
    request = { query: {}, headers: { 'x-cdp-request-id': 'req-1' } }
    h = {
      response: vi.fn().mockReturnThis(),
      code: vi.fn().mockReturnThis()
    }
    const realGet = config.get.bind(config)
    vi.spyOn(config, 'get').mockImplementation(
      (key) =>
        ({
          'migration.fileName': 'secret-file.xlsx',
          'migration.enabled': true
        })[key] ?? realGet(key)
    )
    vi.spyOn(dataProcessorService, 'fetchFileFromS3').mockResolvedValue(
      Buffer.from('data')
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('migrates the configured file without exposing its name', async () => {
    const result = { processResult: { a: 1 }, migrationResult: { b: 2 } }
    vi.spyOn(dataProcessorService, 'processAndMigrateFile').mockResolvedValue(
      result
    )
    request.query = { entityType: 'fuels', verbose: 'true' }

    await handleProcessAndMigrateFile(request, h)

    expect(dataProcessorService.fetchFileFromS3).toHaveBeenCalledWith(
      expect.any(String),
      'secret-file.xlsx'
    )
    expect(dataProcessorService.processAndMigrateFile).toHaveBeenCalledWith(
      expect.any(Buffer),
      'secret-file.xlsx',
      { enableMigration: true, entityType: 'fuels', verbose: true }
    )
    const body = h.response.mock.calls[0][0]
    expect(body).toMatchObject({
      success: true,
      entityType: 'fuels',
      requestId: 'req-1'
    })
    expect(body).not.toHaveProperty('fileName')
    expect(h.code).toHaveBeenCalledWith(200)
  })

  it('defaults entityType and requestId', async () => {
    request.headers = {}
    vi.spyOn(dataProcessorService, 'processAndMigrateFile').mockResolvedValue(
      {}
    )

    await handleProcessAndMigrateFile(request, h)

    expect(h.response.mock.calls[0][0]).toMatchObject({
      entityType: 'both',
      requestId: 'unknown'
    })
  })

  it('returns 400 when the file name secret is not configured', async () => {
    config.get.mockImplementation(() => '')

    const response = await handleProcessAndMigrateFile(request, h)

    expect(response.output.statusCode).toBe(400)
    expect(dataProcessorService.fetchFileFromS3).not.toHaveBeenCalled()
  })

  it('returns 400 for an invalid entityType', async () => {
    request.query.entityType = 'bogus'

    const response = await handleProcessAndMigrateFile(request, h)

    expect(response.output.statusCode).toBe(400)
  })

  it.each([
    ['S3BackendError', new S3BackendError('s3')],
    ['MigrationError', new MigrationError('mig')],
    ['DataProcessorError', new dataProcessorService.DataProcessorError('dp')]
  ])('maps %s to 502', async (_name, error) => {
    vi.spyOn(dataProcessorService, 'processAndMigrateFile').mockRejectedValue(
      error
    )

    const response = await handleProcessAndMigrateFile(request, h)

    expect(response.output.statusCode).toBe(502)
  })

  it('rethrows unexpected errors', async () => {
    vi.spyOn(dataProcessorService, 'processAndMigrateFile').mockRejectedValue(
      new Error('boom')
    )

    await expect(handleProcessAndMigrateFile(request, h)).rejects.toThrow(
      'boom'
    )
  })
})
