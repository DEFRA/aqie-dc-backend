import { beforeEach, describe, expect, test, vi } from 'vitest'
import Inert from '@hapi/inert'
import H2o2 from '@hapi/h2o2'
import { router } from '#src/plugins/router.js'

describe('router plugin', () => {
  let server

  beforeEach(() => {
    server = {
      register: vi.fn().mockResolvedValue(undefined),
      route: vi.fn()
    }
  })

  test('has the expected plugin name', () => {
    expect(router.plugin.name).toBe('router')
  })

  test('registers plugins and application route groups', async () => {
    await router.plugin.register(server, {})

    expect(server.register).toHaveBeenNthCalledWith(1, Inert)
    expect(server.register).toHaveBeenNthCalledWith(2, H2o2)

    expect(server.route).toHaveBeenCalled()
    expect(server.route.mock.calls.length).toBeGreaterThanOrEqual(7)
  })

  test('registers the proxy route', async () => {
    await router.plugin.register(server, {})

    const proxyRouteCall = server.route.mock.calls
      .flat()
      .find(
        (route) =>
          route?.method === 'POST' &&
          route?.path === '/upload-and-scan/{uploadId}'
      )

    expect(proxyRouteCall).toMatchObject({
      method: 'POST',
      path: '/upload-and-scan/{uploadId}',
      options: {
        auth: false
      }
    })
  })
})
