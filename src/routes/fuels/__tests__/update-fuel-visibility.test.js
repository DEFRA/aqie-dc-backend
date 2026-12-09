import { beforeEach, describe, test, expect, vi } from 'vitest'

import { updateFuelVisibility } from '../update-fuel-visibility.js'
import { statusCodes } from '../../../common/constants/status-codes.js'

const { updateVisibilityMock } = vi.hoisted(() => ({
  updateVisibilityMock: vi.fn()
}))

vi.mock('../../../controllers/appliances-controller.js', () => ({
  updateApplianceVisibility: updateVisibilityMock
}))

describe('PATCH /fuels/{id}/visibility', () => {
  let mockRequest
  let mockToolkit

  beforeEach(() => {
    updateVisibilityMock.mockReset()
    mockToolkit = {
      response: vi.fn((data) => ({
        code: vi.fn((code) => ({ ...data, statusCode: code }))
      }))
    }
    mockRequest = {
      params: { id: 'FUEL-123' },
      payload: {
        isVisibleToPublic: true,
        reviewedBy: { name: 'Jane Doe', email: 'jane.doe@example.com' }
      },
      db: {},
      logger: { info: vi.fn(), error: vi.fn() }
    }
  })

  test('updates visibility for the fuel type', async () => {
    updateVisibilityMock.mockResolvedValue({ success: true })

    const result = await updateFuelVisibility.handler(mockRequest, mockToolkit)

    expect(result.statusCode).toBe(statusCodes.ok)
    expect(updateVisibilityMock).toHaveBeenCalledWith(
      mockRequest.db,
      'FUEL-123',
      true,
      mockRequest.logger,
      { name: 'Jane Doe', email: 'jane.doe@example.com' },
      'fuel'
    )
  })

  test.each([
    [{ notFound: true }, statusCodes.notFound],
    [{ incomplete: true }, statusCodes.conflict]
  ])('maps %j to %i', async (failure, code) => {
    updateVisibilityMock.mockResolvedValue({ success: false, ...failure })

    const result = await updateFuelVisibility.handler(mockRequest, mockToolkit)

    expect(result.statusCode).toBe(code)
  })

  test('route configuration', () => {
    expect(updateFuelVisibility.method).toBe('PATCH')
    expect(updateFuelVisibility.path).toBe('/fuels/{id}/visibility')
  })
})
