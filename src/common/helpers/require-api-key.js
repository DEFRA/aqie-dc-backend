import Boom from '@hapi/boom'
import { timingSafeEqual } from 'node:crypto'

import { config } from '#src/config.js'

export function requireApiKey(request, _h) {
  const configuredKey = config.get('cdpXApiKey')
  const suppliedKey = request.headers['x-api-key']

  if (
    typeof configuredKey !== 'string' ||
    configuredKey.length === 0 ||
    typeof suppliedKey !== 'string'
  ) {
    throw Boom.unauthorized('Unauthorized')
  }

  const configuredBuffer = Buffer.from(configuredKey)
  const suppliedBuffer = Buffer.from(suppliedKey)

  if (
    configuredBuffer.length !== suppliedBuffer.length ||
    !timingSafeEqual(configuredBuffer, suppliedBuffer)
  ) {
    throw Boom.unauthorized('Unauthorized')
  }

  return true
}
