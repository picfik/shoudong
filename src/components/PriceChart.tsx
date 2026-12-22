import { useMemo } from 'react'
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

export default function PriceChart({ prices, trades, cycles }: Props) {
  const points = useMemo(() => calculateMovingAverages(prices), [prices])
  if (points.length === 0) {
    return <div className="chart-empty">暂无日线数据</div>
  }

  const plotWidth = WIDTH - MARGIN.left - MARGIN.right
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom
  const tradableTrades = trades.filter(
    (trade) => trade.date >= points[0].date && trade.date <= points[points.length - 1].date
  )
  const values = points.flatMap((point) => [
    point.close,
    point.ma5,
    point.ma20,
    point.ma60,
    point.ma200
  ]).filter((value): value is number => value !== null)
  values.push(...tradableTrades.map((trade) => trade.price))
  const min = Math.min(...values)
  const max = Math.max(...values)
  const spread = max - min || max * 0.04 || 1
  const minValue = min - spread * 0.06
  const maxValue = max + spread * 0.06
  const x = (index: number) =>
    MARGIN.left + (points.length > 1 ? (index / (points.length - 1)) * plotWidth : plotWidth / 2)
  const y = (value: number) =>
    MARGIN.top + ((maxValue - value) / (maxValue - minValue)) * plotHeight
  const line = (key: 'close' | 'ma5' | 'ma20' | 'ma60' | 'ma200') =>
    points
      .map((point, index) => {
        const value = point[key]
        return value === null
          ? ''
          : `${x(index).toFixed(1)},${y(value).toFixed(1)}`
      })
      .filter(Boolean)
      .join(' ')
  const dateTicks = Array.from({ length: 5 }, (_, index) => {
    const pointIndex = Math.round((index / 4) * (points.length - 1))
    return { point: points[pointIndex], x: x(pointIndex) }
  })
  const cycleBySell = new Map(cycles.map((cycle) => [cycle.sellTradeId, cycle]))
  const markers = tradableTrades.map((trade, index) => {
    const pointIndex = findNearestPriceIndex(points, trade.date)
    return {
      trade,
      x: x(pointIndex),
      y: y(trade.price),
      labelOffset: index % 2 === 0 ? -12 : 16,
      cycle: cycleBySell.get(trade.id)
    }
  })

  return (
    <div className="price-chart-wrap">
      <div className="chart-legend">
        <span><i className="legend-price" />每日收盘价</span>
        {SERIES.map((series) => (
          <span key={series.key}><i style={{ backgroundColor: series.color }} />{series.label}</span>
        ))}
        <span><i className="legend-buy" />买入</span>
        <span><i className="legend-sell" />卖出</span>
      </div>
      <svg
        className="price-chart"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label="历史每日价格、移动平均线与买卖点"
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
      </svg>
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
