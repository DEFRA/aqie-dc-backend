import process from 'node:process'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const startServer = vi.fn()
const logger = {
  info: vi.fn(),
  error: vi.fn()
}
const createLogger = vi.fn(() => logger)

vi.mock('#src/common/helpers/start-server.js', () => ({ startServer }))
vi.mock('#src/common/helpers/logging/logger.js', () => ({ createLogger }))

describe('application entry point', () => {
  let processOnSpy

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    process.exitCode = undefined
    processOnSpy = vi
      .spyOn(process, 'on')
      .mockImplementation((_event, _handler) => process)
  })

  afterEach(() => {
    processOnSpy.mockRestore()
    process.exitCode = undefined
  })

  test('starts the server and registers an unhandled rejection handler', async () => {
    await import('#src/index.js')

    expect(startServer).toHaveBeenCalledOnce()
    expect(processOnSpy).toHaveBeenCalledWith(
      'unhandledRejection',
      expect.any(Function)
    )
  })

  test('logs unhandled rejections and sets a failing exit code', async () => {
    await import('#src/index.js')

    const handler = processOnSpy.mock.calls.find(
      ([event]) => event === 'unhandledRejection'
    )[1]
    const error = new Error('Unhandled failure')

    handler(error)

    expect(createLogger).toHaveBeenCalledOnce()
    expect(logger.info).toHaveBeenCalledWith('Unhandled rejection')
    expect(logger.error).toHaveBeenCalledWith(error)
    expect(process.exitCode).toBe(1)
  })
})
