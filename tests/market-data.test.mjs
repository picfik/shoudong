import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchHistoricalPrices } from '../src/lib/market-data.ts'

test('falls back to the public daily series when adjusted daily data is absent', async () => {
  const originalFetch = globalThis.fetch
  let requestedUrl = ''
  globalThis.fetch = async (input) => {
    requestedUrl = String(input)
    return new Response(JSON.stringify({
      data: {
        sh513330: {
          day: [
            ['2026-01-02', '0.500', '0.510', '0.520', '0.490', '1000'],
            ['2026-01-05', '0.510', '0.515', '0.520', '0.505', '1200']
          ]
        }
      }
    }), { status: 200 })
  }

  try {
    const points = await fetchHistoricalPrices(
      '513330',
      '2026-01-01',
      '2026-01-05'
    )
    assert.deepEqual(points.map(({ date, close }) => ({ date, close })), [
      { date: '2026-01-02', close: 0.51 },
      { date: '2026-01-05', close: 0.515 }
    ])
    assert.match(requestedUrl, /sh513330/)
  } finally {
    globalThis.fetch = originalFetch
  }
})
