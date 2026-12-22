import type { DailyPrice } from './database'

export type MovingAveragePoint = DailyPrice & {
  ma5: number | null
  ma20: number | null
  ma60: number | null
  ma200: number | null
}

export function calculateMovingAverages(
  prices: DailyPrice[]
): MovingAveragePoint[] {
  const sorted = [...prices].sort((first, second) =>
    first.date.localeCompare(second.date)
  )
  const windows = [5, 20, 60, 200]
  const rolling = new Map(windows.map((window) => [window, 0]))

  return sorted.map((point, index) => {
    const values: Record<number, number | null> = {}
    for (const window of windows) {
      rolling.set(window, (rolling.get(window) ?? 0) + point.close)
      const expiredIndex = index - window
      if (expiredIndex >= 0) {
        rolling.set(
          window,
          (rolling.get(window) ?? 0) - sorted[expiredIndex].close
        )
      }
      values[window] =
        index + 1 >= window ? (rolling.get(window) ?? 0) / window : null
    }
    return {
      ...point,
      ma5: values[5] ?? null,
      ma20: values[20] ?? null,
      ma60: values[60] ?? null,
      ma200: values[200] ?? null
    }
  })
}
