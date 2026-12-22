import { useEffect, useMemo, useState } from 'react'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent
} from 'react'
import type { DailyPrice } from '../lib/database'
import { calculateMovingAverages } from '../lib/chart-data'
import type { ClosedCycle, Trade } from '../lib/portfolio'

const WIDTH = 1000
const HEIGHT = 390
const MARGIN = { top: 24, right: 28, bottom: 42, left: 78 }

const SERIES = [
  { key: 'ma5', label: '5日线', color: '#d34f45' },
  { key: 'ma20', label: '20日线', color: '#378252' },
  { key: 'ma60', label: '60日线', color: '#3972bd' },
  { key: 'ma200', label: '200日线', color: '#dc8b2e' }
] as const

type Props = {
  prices: DailyPrice[]
  trades: Trade[]
  cycles: ClosedCycle[]
}

type ChartRange = {
  start: number
  end: number
}

export default function PriceChart({ prices, trades, cycles }: Props) {
  const points = useMemo(() => calculateMovingAverages(prices), [prices])
  const dataKey = `${points.length}:${points[0]?.date ?? ''}:${points.at(-1)?.date ?? ''}`
  const [range, setRange] = useState<ChartRange | null>(null)
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)

  useEffect(() => {
    setRange(null)
    setHoverIndex(null)
  }, [dataKey])

  if (points.length === 0) {
    return <div className="chart-empty">暂无日线数据</div>
  }

  const plotWidth = WIDTH - MARGIN.left - MARGIN.right
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom
  const lastIndex = points.length - 1
  const startIndex = Math.max(0, Math.min(range?.start ?? 0, lastIndex))
  const endIndex = Math.max(
    startIndex,
    Math.min(range?.end ?? lastIndex, lastIndex)
  )
  const visiblePoints = points.slice(startIndex, endIndex + 1)
  const visibleTrades = trades.filter(
    (trade) =>
      trade.date >= visiblePoints[0].date &&
      trade.date <= visiblePoints[visiblePoints.length - 1].date
  )
  const values = visiblePoints
    .flatMap((point) => [
      point.close,
      point.ma5,
      point.ma20,
      point.ma60,
      point.ma200
    ])
    .filter((value): value is number => value !== null)
  values.push(...visibleTrades.map((trade) => trade.price))
  const min = Math.min(...values)
  const max = Math.max(...values)
  const spread = max - min || max * 0.04 || 1
  const minValue = min - spread * 0.06
  const maxValue = max + spread * 0.06
  const x = (index: number) =>
    MARGIN.left +
    (visiblePoints.length > 1
      ? (index / (visiblePoints.length - 1)) * plotWidth
      : plotWidth / 2)
  const xForGlobalIndex = (index: number) => x(index - startIndex)
  const y = (value: number) =>
    MARGIN.top + ((maxValue - value) / (maxValue - minValue)) * plotHeight
  const line = (key: 'close' | 'ma5' | 'ma20' | 'ma60' | 'ma200') =>
    visiblePoints
      .map((point, index) => {
        const value = point[key]
        return value === null
          ? ''
          : `${x(index).toFixed(1)},${y(value).toFixed(1)}`
      })
      .filter(Boolean)
      .join(' ')
  const dateTicks = Array.from({ length: 5 }, (_, index) => {
    const pointIndex = Math.round((index / 4) * (visiblePoints.length - 1))
    return { point: visiblePoints[pointIndex], x: x(pointIndex) }
  })
  const cycleBySell = new Map(cycles.map((cycle) => [cycle.sellTradeId, cycle]))
  const markers = visibleTrades.map((trade, index) => {
    const pointIndex = findNearestPriceIndex(points, trade.date)
    return {
      trade,
      x: xForGlobalIndex(pointIndex),
      y: y(trade.price),
      labelOffset: index % 2 === 0 ? -12 : 16,
      cycle: cycleBySell.get(trade.id)
    }
  })
  const visibleHoverIndex =
    hoverIndex !== null && hoverIndex >= startIndex && hoverIndex <= endIndex
      ? hoverIndex
      : null
  const hoveredPoint =
    visibleHoverIndex === null ? undefined : points[visibleHoverIndex]
  const hoveredTrades =
    visibleHoverIndex === null
      ? []
      : visibleTrades.filter(
          (trade) => findNearestPriceIndex(points, trade.date) === visibleHoverIndex
        )
  const hoveredX =
    visibleHoverIndex === null ? 0 : xForGlobalIndex(visibleHoverIndex)
  const hoveredY = hoveredPoint ? y(hoveredPoint.close) : 0

  function zoom(factor: number) {
    const currentLength = endIndex - startIndex + 1
    const minimumLength = Math.min(20, points.length)
    const nextLength = Math.max(
      minimumLength,
      Math.min(points.length, Math.round(currentLength * factor))
    )
    if (nextLength === currentLength) return
    const center = (startIndex + endIndex) / 2
    const nextStart = Math.max(
      0,
      Math.min(points.length - nextLength, Math.round(center - (nextLength - 1) / 2))
    )
    setRange(
      nextLength === points.length
        ? null
        : { start: nextStart, end: nextStart + nextLength - 1 }
    )
    setHoverIndex(null)
  }

  function pan(direction: -1 | 1) {
    const length = endIndex - startIndex + 1
    const step = Math.max(1, Math.round(length * 0.65))
    const nextStart = Math.max(
      0,
      Math.min(points.length - length, startIndex + direction * step)
    )
    if (nextStart === startIndex) return
    setRange({ start: nextStart, end: nextStart + length - 1 })
    setHoverIndex(null)
  }

  function updateHover(event: ReactPointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    if (bounds.width === 0) return
    const chartX = ((event.clientX - bounds.left) / bounds.width) * WIDTH
    if (chartX < MARGIN.left || chartX > WIDTH - MARGIN.right) {
      setHoverIndex(null)
      return
    }
    const ratio = (chartX - MARGIN.left) / plotWidth
    const pointIndex =
      startIndex + Math.round(ratio * (visiblePoints.length - 1))
    setHoverIndex(Math.max(startIndex, Math.min(endIndex, pointIndex)))
  }

  function handleKeyDown(event: ReactKeyboardEvent<SVGSVGElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const current = visibleHoverIndex ?? Math.round((startIndex + endIndex) / 2)
    const direction = event.key === 'ArrowLeft' ? -1 : 1
    setHoverIndex(Math.max(startIndex, Math.min(endIndex, current + direction)))
  }

  function handleWheel(event: ReactWheelEvent<SVGSVGElement>) {
    if (!event.ctrlKey) return
    event.preventDefault()
    zoom(event.deltaY < 0 ? 0.75 : 1.33)
  }

  const tooltipLeftSide = hoveredX > WIDTH * 0.68
  const tooltipTop = Math.max(8, Math.min(78, (hoveredY / HEIGHT) * 100))

  return (
    <div className="price-chart-wrap">
      <div className="chart-interaction-bar">
        <span className="chart-interaction-hint">
          悬停或点击查看明细；按住 Ctrl 滚轮可缩放，方向键可逐日浏览
        </span>
        <div className="chart-controls" aria-label="图表浏览控制">
          <button
            type="button"
            aria-label="向较早日期移动"
            title="向较早日期移动"
            disabled={startIndex === 0}
            onClick={() => pan(-1)}
          >
            ←
          </button>
          <button
            type="button"
            aria-label="缩小图表"
            title="缩小"
            disabled={visiblePoints.length === points.length}
            onClick={() => zoom(1.7)}
          >
            −
          </button>
          <button
            type="button"
            aria-label="放大图表"
            title="放大"
            disabled={visiblePoints.length <= Math.min(20, points.length)}
            onClick={() => zoom(0.6)}
          >
            +
          </button>
          <button
            type="button"
            aria-label="向较新日期移动"
            title="向较新日期移动"
            disabled={endIndex === lastIndex}
            onClick={() => pan(1)}
          >
            →
          </button>
          <button
            type="button"
            aria-label="重置图表缩放"
            title="重置"
            disabled={range === null}
            onClick={() => {
              setRange(null)
              setHoverIndex(null)
            }}
          >
            重置
          </button>
        </div>
      </div>
      <div className="chart-range-label">
        {visiblePoints[0].date} — {visiblePoints[visiblePoints.length - 1].date}
        <span>（{visiblePoints.length} 个交易日）</span>
      </div>
      <div className="chart-legend">
        <span><i className="legend-price" />每日收盘价</span>
        {SERIES.map((series) => (
          <span key={series.key}><i style={{ backgroundColor: series.color }} />{series.label}</span>
        ))}
        <span><i className="legend-buy" />买入</span>
        <span><i className="legend-sell" />卖出</span>
      </div>
      <div className="chart-plot-area">
        <svg
          className="price-chart"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="img"
          aria-label="互动式历史价格图表；悬停查看行情，按左右方向键逐日浏览"
          tabIndex={0}
          onPointerMove={updateHover}
          onPointerDown={updateHover}
          onPointerLeave={(event) => {
            if (event.pointerType === 'mouse') setHoverIndex(null)
          }}
          onKeyDown={handleKeyDown}
          onWheel={handleWheel}
        >
          {Array.from({ length: 5 }, (_, index) => {
            const value = maxValue - ((maxValue - minValue) * index) / 4
            const lineY = MARGIN.top + (plotHeight * index) / 4
            return (
              <g key={index}>
                <line
                  x1={MARGIN.left}
                  x2={WIDTH - MARGIN.right}
                  y1={lineY}
                  y2={lineY}
                  className="chart-grid-line"
                />
                <text x={MARGIN.left - 10} y={lineY + 4} textAnchor="end" className="chart-axis-text">
                  {value.toFixed(3)}
                </text>
              </g>
            )
          })}
          <polyline
            points={line('close')}
            fill="none"
            stroke="#929894"
            strokeWidth="1.7"
            strokeDasharray="5 5"
            vectorEffect="non-scaling-stroke"
          />
          {SERIES.map((series) => (
            <polyline
              key={series.key}
              points={line(series.key)}
              fill="none"
              stroke={series.color}
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {dateTicks.map(({ point, x: tickX }, index) => (
            <text
              key={`${point.date}-${index}`}
              x={tickX}
              y={HEIGHT - 14}
              textAnchor={index === 0 ? 'start' : index === dateTicks.length - 1 ? 'end' : 'middle'}
              className="chart-axis-text"
            >
              {point.date.slice(2, 7)}
            </text>
          ))}
          {markers.map(({ trade, x: markerX, y: markerY, labelOffset, cycle }) => {
            const isBuy = trade.side === 'buy'
            const profit = cycle?.profit ?? trade.profit
            const hasClosedCycle = !isBuy && Boolean(cycle)
            const label = profit >= 0
              ? `盈 +¥${Math.round(profit).toLocaleString('zh-CN')}`
              : `亏 -¥${Math.round(Math.abs(profit)).toLocaleString('zh-CN')}`
            const tone = profit >= 0 ? '#bd4f43' : '#34764d'
            return (
              <g key={trade.id}>
                <title>
                  {`${trade.date} ${isBuy ? '买入' : '卖出'} ${trade.price.toFixed(4)} 元`}
                  {hasClosedCycle ? `，${label}` : ''}
                </title>
                {isBuy ? (
                  <path
                    d={`M ${markerX} ${markerY - 6} L ${markerX - 5} ${markerY + 4} L ${markerX + 5} ${markerY + 4} Z`}
                    fill="#d34f45"
                    stroke="#fff"
                    strokeWidth="1.4"
                  />
                ) : (
                  <path
                    d={`M ${markerX} ${markerY + 6} L ${markerX - 5} ${markerY - 4} L ${markerX + 5} ${markerY - 4} Z`}
                    fill="#378252"
                    stroke="#fff"
                    strokeWidth="1.4"
                  />
                )}
                {hasClosedCycle && (
                  <text
                    x={markerX}
                    y={markerY + labelOffset}
                    textAnchor="middle"
                    fill={tone}
                    className="chart-profit-label"
                  >
                    {label}
                  </text>
                )}
              </g>
            )
          })}
          {hoveredPoint && (
            <g className="chart-crosshair">
              <line
                x1={hoveredX}
                x2={hoveredX}
                y1={MARGIN.top}
                y2={HEIGHT - MARGIN.bottom}
              />
              <line
                x1={MARGIN.left}
                x2={WIDTH - MARGIN.right}
                y1={hoveredY}
                y2={hoveredY}
              />
              <circle cx={hoveredX} cy={hoveredY} r="4" className="chart-crosshair-dot" />
              {SERIES.map((series) => {
                const value = hoveredPoint[series.key]
                return value === null ? null : (
                  <circle
                    key={series.key}
                    cx={hoveredX}
                    cy={y(value)}
                    r="3.5"
                    fill={series.color}
                    stroke="#fff"
                    strokeWidth="1.5"
                  />
                )
              })}
            </g>
          )}
        </svg>
        {hoveredPoint && (
          <div
            className={`chart-tooltip ${tooltipLeftSide ? 'left' : 'right'}`}
            style={{ left: `${(hoveredX / WIDTH) * 100}%`, top: `${tooltipTop}%` }}
            role="status"
          >
            <strong>{hoveredPoint.date}</strong>
            <div className="chart-tooltip-row">
              <i className="tooltip-price" />收盘价 <b>¥{formatPrice(hoveredPoint.close)}</b>
            </div>
            {SERIES.map((series) => {
              const value = hoveredPoint[series.key]
              return value === null ? null : (
                <div className="chart-tooltip-row" key={series.key}>
                  <i style={{ backgroundColor: series.color }} />{series.label}
                  <b>¥{formatPrice(value)}</b>
                </div>
              )
            })}
            {hoveredTrades.length > 0 && (
              <ul className="chart-tooltip-trades">
                {hoveredTrades.map((trade) => {
                  const cycle = cycleBySell.get(trade.id)
                  const result = cycle
                    ? ` · ${cycle.profit >= 0 ? '盈' : '亏'} ${formatMoney(cycle.profit)}`
                    : ''
                  return (
                    <li key={trade.id} className={trade.side}>
                      {trade.side === 'buy' ? '买入' : '卖出'} {formatPrice(trade.price)}
                      {' × '}{trade.quantity.toLocaleString()} 份{result}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
      </div>
      <div className="chart-legend-note">可使用图表上方的缩放/移动按钮，也可按住 Ctrl 滚轮缩放；聚焦图表后用 ←/→ 键逐日查看。</div>
    </div>
  )
}

function findNearestPriceIndex(
  points: ReturnType<typeof calculateMovingAverages>,
  date: string
): number {
  let low = 0
  let high = points.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (points[middle].date < date) low = middle + 1
    else high = middle
  }
  if (low === 0) return 0
  if (low === points.length) return points.length - 1
  return points[low].date === date ? low : low - 1
}

function formatPrice(value: number): string {
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4
  })
}

function formatMoney(value: number): string {
  const prefix = value >= 0 ? '+' : '−'
  return `${prefix}¥${Math.abs(value).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`
}
