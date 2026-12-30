import { describe, it, expect, vi, beforeEach } from 'vitest'

import { getFileFromS3, fileExistsInS3, S3BackendError } from './s3-service.js'

const sendMock = vi.hoisted(() => vi.fn())

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: vi.fn(function () {
    this.send = sendMock
  }),
  GetObjectCommand: vi.fn(function (input) {
    this.input = input
  }),
  HeadObjectCommand: vi.fn(function (input) {
    this.input = input
  })
}))

async function* streamOf(...chunks) {
  for (const chunk of chunks) {
    yield chunk
  }
}

describe('S3 Service', () => {
  beforeEach(() => {
    sendMock.mockReset()
  })

  describe('S3BackendError', () => {
    it('defaults status to null and omits cause', () => {
      const error = new S3BackendError('boom')
      expect(error.status).toBeNull()
      expect(error.cause).toBeUndefined()
    })

    it('keeps status and cause when provided', () => {
      const cause = new Error('root')
      const error = new S3BackendError('boom', { status: 502, cause })
      expect(error.status).toBe(502)
      expect(error.cause).toBe(cause)
    })
  })

  describe('getFileFromS3', () => {
    it('returns the concatenated body as a buffer', async () => {
      sendMock.mockResolvedValueOnce({
        Body: streamOf(Buffer.from('ab'), Buffer.from('cd'))
      })

      const result = await getFileFromS3('bucket', 'key.xlsx')

      expect(result.toString()).toBe('abcd')
      expect(sendMock.mock.calls[0][0].input).toEqual({
        Bucket: 'bucket',
        Key: 'key.xlsx'
      })
    })

    it('wraps failures in S3BackendError', async () => {
      sendMock.mockRejectedValueOnce(new Error('denied'))

      await expect(getFileFromS3('bucket', 'key.xlsx')).rejects.toThrow(
        S3BackendError
      )
    })
  })

  describe('fileExistsInS3', () => {
    it('returns true when the object exists', async () => {
      sendMock.mockResolvedValueOnce({})
      expect(await fileExistsInS3('bucket', 'key.xlsx')).toBe(true)
    })

    it('returns false on NotFound', async () => {
      const notFound = new Error('missing')
      notFound.name = 'NotFound'
      sendMock.mockRejectedValueOnce(notFound)
      expect(await fileExistsInS3('bucket', 'key.xlsx')).toBe(false)
    })

    it('wraps other errors in S3BackendError', async () => {
      sendMock.mockRejectedValueOnce(new Error('denied'))
      await expect(fileExistsInS3('bucket', 'key.xlsx')).rejects.toThrow(
        S3BackendError
      )
    })
  })
})
