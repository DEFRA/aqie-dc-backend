import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const mainMock = vi.fn()
const destroyMock = vi.fn()
const lockMock = vi.fn()

vi.mock('../../sqs/client.js', () => ({
  main: mainMock,
  sqsClient: { destroy: destroyMock }
}))

const sqsScheduler = (await import('../sqs-scheduler.js')).default
const { getNextUtcPollTime } = await import('../sqs-scheduler.js')

describe('SQS UTC scheduler', () => {
  let server

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-30T12:10:00.000Z'))
    server = {
      events: { on: vi.fn() },
      locker: { lock: lockMock },
      logger: { info: vi.fn(), error: vi.fn() }
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  test('calculates UTC quarter-hour boundaries', () => {
    expect(
      getNextUtcPollTime(new Date('2026-12-30T12:10:00.000Z')).toISOString()
    ).toBe('2026-12-30T12:15:00.000Z')
    expect(
      getNextUtcPollTime(new Date('2026-12-30T12:15:00.000Z')).toISOString()
    ).toBe('2026-12-30T12:15:00.000Z')
  })

  test('polls at the next boundary and frees the slot lock', async () => {
    const freeMock = vi.fn()
    lockMock.mockResolvedValue({ free: freeMock })

    let startHandler
    server.events.on.mockImplementation((eventName, handler) => {
      if (eventName === 'start') startHandler = handler
    })

    await sqsScheduler.register(server)
    startHandler()
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)

    expect(lockMock).toHaveBeenCalledWith('sqs-poll:2026-12-30T12:15')
    expect(mainMock).toHaveBeenCalledWith(server)
    expect(freeMock).toHaveBeenCalledOnce()
  })

  test('stops timer and destroys the SQS client', async () => {
    let stopHandler
    server.events.on.mockImplementation((eventName, handler) => {
      if (eventName === 'stop') stopHandler = handler
    })

    await sqsScheduler.register(server)
    stopHandler()

    expect(destroyMock).toHaveBeenCalledOnce()
  })
})
