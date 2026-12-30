import { main, sqsClient } from '../sqs/client.js'
import { config } from '../config.js'

export function getNextUtcPollTime(now = new Date()) {
  const intervalMinutes = config.get('aws.sqs.pollIntervalMinutes')
  const next = new Date(now)
  next.setUTCSeconds(0, 0)

  const remainder = next.getUTCMinutes() % intervalMinutes
  if (
    remainder === 0 &&
    now.getUTCSeconds() === 0 &&
    now.getUTCMilliseconds() === 0
  ) {
    return next
  }

  next.setUTCMinutes(next.getUTCMinutes() + (intervalMinutes - remainder))
  return next
}

export default {
  name: 'sqsScheduler',
  register: async function (server) {
    let timer
    let stopped = false

    const scheduleNextPoll = () => {
      if (stopped) {
        return
      }

      const nextPoll = getNextUtcPollTime()
      timer = setTimeout(
        async () => {
          const slot = nextPoll.toISOString().slice(0, 16)

          try {
            const lock = await server.locker.lock(`sqs-poll:${slot}`)
            if (!lock) {
              server.logger?.info(
                { slot },
                'SQS poll skipped because another backend instance holds the slot'
              )
            } else {
              try {
                await main(server)
              } finally {
                await lock.free()
              }
            }
          } catch (error) {
            server.logger?.error(
              { err: error, slot },
              'Scheduled SQS poll failed'
            )
          } finally {
            scheduleNextPoll()
          }
        },
        Math.max(0, nextPoll.getTime() - Date.now())
      )
    }

    server.events.on('start', () => {
      scheduleNextPoll()
    })

    server.events.on('stop', () => {
      stopped = true
      if (timer) {
        clearTimeout(timer)
      }
      sqsClient.destroy()
    })
  }
}
