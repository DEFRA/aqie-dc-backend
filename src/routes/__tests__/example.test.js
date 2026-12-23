import { beforeEach, describe, expect, test, vi } from 'vitest'
import { example } from '#src/routes/example.js'
import { findAllExampleData, findExampleData } from '#src/example-find.js'

vi.mock('#src/example-find.js', () => ({
  findAllExampleData: vi.fn(),
  findExampleData: vi.fn()
}))

describe('example routes', () => {
  let h

  beforeEach(() => {
    h = {
      response: vi.fn((data) => ({
        code: vi.fn(() => data)
      }))
    }
  })

  test('GET /example returns all entities', async () => {
    const entities = [{ id: '1' }]
    findAllExampleData.mockResolvedValue(entities)

    await example[0].handler({ db: {} }, h)

    expect(findAllExampleData).toHaveBeenCalledWith({})
    expect(h.response).toHaveBeenCalledWith({ message: 'success', entities })
  })

  test('GET /example/{exampleId} returns a found entity', async () => {
    const entity = { id: '1' }
    findExampleData.mockResolvedValue(entity)

    await example[1].handler({ db: {}, params: { exampleId: '1' } }, h)

    expect(findExampleData).toHaveBeenCalledWith({}, '1')
    expect(h.response).toHaveBeenCalledWith({ message: 'success', entity })
  })

  test('GET /example/{exampleId} returns 404 for missing entity', async () => {
    findExampleData.mockResolvedValue(null)

    const result = await example[1].handler(
      { db: {}, params: { exampleId: 'missing' } },
      h
    )

    expect(result.isBoom).toBe(true)
    expect(result.output.statusCode).toBe(404)
  })

  test('exports the expected route methods and paths', () => {
    expect(example[0].method).toBe('GET')
    expect(example[0].path).toBe('/example')
    expect(example[1].method).toBe('GET')
    expect(example[1].path).toBe('/example/{exampleId}')
  })
})
