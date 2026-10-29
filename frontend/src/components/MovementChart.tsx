import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { TooltipContentProps } from 'recharts'
import type { OutlierResult } from '../types'
import { formatInches } from '../lib/outliers'

const ACTUAL_COLOR = '#b24a35'
const AVERAGE_COLOR = '#f2a93b'

interface DotProps {
  cx?: number
  cy?: number
}

function createDot(color: string) {
  return function MovementDot({ cx, cy }: DotProps) {
    if (cx === undefined || cy === undefined) return null
    return (
      <circle
        cx={cx}
        cy={cy}
        r={7}
        fill={color}
        stroke="#ffffff"
        strokeWidth={2}
      />
    )
  }
}

const ActualDot = createDot(ACTUAL_COLOR)
const AverageDot = createDot(AVERAGE_COLOR)

interface ChartPoint {
  x: number
  y: number
  series: string
}

function MovementTooltip({
  active,
  payload,
}: TooltipContentProps) {
  if (!active || !payload?.length) return null

  const point = payload[0]?.payload as ChartPoint | undefined
  if (!point) return null

  return (
    <div className="chart-tooltip">
      <span className="chart-tooltip__series">{point.series}</span>
      <dl className="chart-tooltip__values">
        <div>
          <dt>Horizontal</dt>
          <dd>{formatInches(point.x)}</dd>
        </div>
        <div>
          <dt>Vertical</dt>
          <dd>{formatInches(point.y)}</dd>
        </div>
      </dl>
    </div>
  )
}

export function MovementChart({ result }: { result: OutlierResult }) {
  const actual: ChartPoint = {
    x: result.actualMovement.horizBreak,
    y: result.actualMovement.inducedVertBreak,
    series: 'Actual fastball',
  }
  const average: ChartPoint = {
    x: result.slotAverageMovement.horizBreak,
    y: result.slotAverageMovement.inducedVertBreak,
    series: `${result.armSlotCategory ?? 'Arm slot'} average`,
  }

  return (
    <div className="chart-block">
      <div className="chart-heading">
        <div>
          <h3>2026 Movement Profile (Induced Break)</h3>
          <p>Actual movement compared with the arm-slot group average.</p>
        </div>
        <div className="chart-legend" aria-hidden="true">
          <span>
            <i className="legend-dot legend-dot--actual" />
            Actual fastball
          </span>
          <span>
            <i className="legend-dot legend-dot--average" />
            Slot average
          </span>
        </div>
      </div>

      <div
        className="chart-shell"
        role="img"
        aria-label={`Scatter plot comparing ${result.pitcherName}'s actual four-seam movement with the ${result.armSlotCategory ?? 'arm-slot'} average. Actual: ${formatInches(actual.x)} horizontal, ${formatInches(actual.y)} vertical. Average: ${formatInches(average.x)} horizontal, ${formatInches(average.y)} vertical.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 12, right: 20, bottom: 44, left: 8 }}>
            <CartesianGrid stroke="#e7e1d6" strokeDasharray="3 4" />
            <XAxis
              type="number"
              dataKey="x"
              domain={[-25, 25]}
              ticks={[-24, -18, -12, -6, 0, 6, 12, 18, 24]}
              allowDataOverflow
              tickLine={false}
              axisLine={{ stroke: '#c9c2b6' }}
              tick={{ fill: '#736c61', fontSize: 12 }}
              label={{
                value: 'Horizontal Break (Inches)',
                position: 'insideBottom',
                offset: -28,
                fill: '#4b463e',
                fontSize: 12,
              }}
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={[-25, 25]}
              ticks={[-24, -18, -12, -6, 0, 6, 12, 18, 24]}
              allowDataOverflow
              width={72}
              tickLine={false}
              axisLine={{ stroke: '#c9c2b6' }}
              tick={{ fill: '#736c61', fontSize: 12 }}
              label={{
                value: 'Induced Vertical Break (Inches)',
                angle: -90,
                position: 'insideLeft',
                offset: 12,
                fill: '#4b463e',
                fontSize: 12,
                style: { textAnchor: 'middle' },
              }}
            />
            <ReferenceLine x={0} stroke="#c9c2b6" />
            <ReferenceLine y={0} stroke="#c9c2b6" />
            <ReferenceLine
              segment={[
                { x: actual.x, y: actual.y },
                { x: average.x, y: average.y },
              ]}
              stroke="#8f8779"
              strokeDasharray="5 5"
            />
            <Tooltip
              content={MovementTooltip}
              cursor={{ stroke: '#b9b1a3', strokeDasharray: '3 3' }}
              isAnimationActive={false}
            />
            <Scatter
              name="Actual fastball"
              data={[actual]}
              fill={ACTUAL_COLOR}
              shape={<ActualDot />}
              isAnimationActive={false}
            />
            <Scatter
              name="Slot average"
              data={[average]}
              fill={AVERAGE_COLOR}
              shape={<AverageDot />}
              isAnimationActive={false}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
