import type { CSSProperties } from 'react'

import { measurements, type Measurements } from './measurementData'
import { laterComparisons } from './laterComparisons'
import './measurement-chart.css'

const history = [...measurements, ...Object.values(laterComparisons).map(point => ({ ...point, label: point.title }))]
export const experimentNumbers = ['Baseline', '1', '2', '3', '4', '5', '6a', '6b', '7', '8', '9', '10', '11', '12', '13', ...Object.values(laterComparisons).map((_, i) => String(14 + i))]

type Reading = { [K in keyof Measurements]: number | null }

export type MeasurementPoint = {
  experiment: string
  label: string
  runId?: string
  value: Reading | null
  control?: Measurements
}

export type MeasurementSeries = {
  title: string
  caption: string
  ddr4From?: string
  logTicks: Record<keyof Measurements, readonly [number, number, ...number[]]>
  points: readonly MeasurementPoint[]
}

export const historicalPoints: readonly MeasurementPoint[] = history.map((point, index) => ({
  ...point,
  experiment: experimentNumbers[index],
}))

const metrics = [
  { key: 'ttftMs', label: 'Time to first token', unit: 'ms', ticks: [0, 100, 200], precision: 2 },
  { key: 'decodeTps', label: 'Decode speed', unit: 'tokens/s', ticks: [0, 700, 1400], precision: 1 },
  { key: 'joulesPerToken', label: 'Module energy', unit: 'J/token', ticks: [0, 0.0125, 0.025], precision: 5 },
] as const satisfies ReadonlyArray<{
  key: keyof Measurements
  label: string
  unit: string
  ticks: readonly [number, number, number]
  precision: number
}>

type Metric = (typeof metrics)[number]

function verticalPosition(ticks: readonly number[], value: number, logarithmic: boolean) {
  const min = ticks[0]
  const max = ticks[ticks.length - 1]
  const fraction = logarithmic ? Math.log(value / min) / Math.log(max / min) : value / max
  return `${(1 - fraction) * 100}%`
}

export function experimentPosition(index: number, count = history.length) {
  return `${5 + (index / Math.max(1, count - 1)) * 90}%`
}

function format(metric: Metric, reading: Reading) {
  return reading[metric.key]?.toFixed(metric.precision) ?? '—'
}

const originalCaption = 'KV260 measurements in experiment order. Time to first token is the average wait across the timed mixed-prompt replies. Decode speed counts the remaining tokens across all replies and divides by the time taken to produce them. Energy per output token includes all the energy used at the K26 module’s supply during the mixed-prompt blocks, including pauses and checks.'

export function MeasurementChart({
  step,
  overview = false,
  series,
  reveal,
  strips,
}: {
  step?: number
  overview?: boolean
  series?: MeasurementSeries
  reveal?: (point: MeasurementPoint, index: number) => boolean
  strips?: readonly { firstIndex: number; lastIndex: number; active: boolean }[]
}) {
  const points = series?.points ?? historicalPoints
  const active = step ?? points.length - 1
  const labels = points.map(point => point.experiment)
  const current = points[active]
  if (!current) return null

  const candidates = points.flatMap((point, index) =>
    (reveal ? reveal(point, index) : overview || index <= active) ? [{ ...point, index }] : [],
  )
  const control = current.control
  const ddr4Start = labels.indexOf(series?.ddr4From ?? '')
  const showDdr4 = ddr4Start >= 0 && active >= ddr4Start
  const ticksFor = (metric: Metric) => series?.logTicks[metric.key] ?? metric.ticks
  const position = (metric: Metric, value: number) => verticalPosition(ticksFor(metric), value, Boolean(series))
  const labelFor = (index: number) => labels[index] === 'Baseline' ? labels[index] : `Experiment ${labels[index]}`

  return (
    <figure className="fpga-measurements" data-logarithmic={Boolean(series)} aria-label="Measured on one KV260">
      {(series || !overview) && (
        <figcaption className="fpga-measurements-caption">
          {(overview ? series?.title : undefined) ?? labelFor(active)}{current.value ? "" : " · No board inference measurement"}
        </figcaption>
      )}
      <div className="fpga-measurements-readings">
        {metrics.map(metric => (
          <div key={metric.key} data-metric={metric.key}>
            <span className="fpga-measurements-symbol" aria-hidden="true" /> {metric.label}
            <div><strong>{current.value ? format(metric, current.value) : '—'}</strong>{current.value?.[metric.key] == null ? '' : ` ${metric.unit}`}</div>
            {control && <span className="fpga-measurements-sr">Starting circuit for this comparison: {format(metric, control)} {metric.unit}</span>}
          </div>
        ))}
      </div>
      <div
        className="fpga-measurements-grid"
        aria-hidden="true"
        data-ddr4-active={ddr4Start >= 0 ? showDdr4 : undefined}
        style={ddr4Start >= 0 ? { '--ddr4-start': experimentPosition(ddr4Start, points.length) } as CSSProperties : undefined}
      >
        {metrics.map(metric => (
          <div className="fpga-measurements-scale" data-metric={metric.key} key={metric.key}>
            <b>{metric.unit}</b>
            {ticksFor(metric).map(tick => (
              <span key={tick} style={{ top: position(metric, tick) }}>
                {tick.toLocaleString('en-GB', { maximumFractionDigits: 4 })}
              </span>
            ))}
          </div>
        ))}
        <div className="fpga-measurements-plot">
          {strips?.map(({ firstIndex, lastIndex, active: stripActive }) => (
            <span
              key={firstIndex}
              className="fpga-measurements-section-strip"
              data-active={stripActive}
              style={{
                insetInlineStart: experimentPosition(firstIndex - 0.5, points.length),
                insetInlineEnd: `calc(100% - ${experimentPosition(lastIndex + 0.5, points.length)})`,
              }}
            />
          ))}
          {ddr4Start >= 0 && (
            <>
              <span className="fpga-measurements-ddr4-region" />
              <div className="fpga-measurements-ddr4-note">
                <span className="fpga-measurements-ddr4-label">Weights + KV<br />cache in DDR4</span>
                <span className="fpga-measurements-ddr4-arrow" />
              </div>
            </>
          )}
          {!overview && (
            <div
              className="fpga-measurements-cursor"
              data-hidden={active === ddr4Start}
              style={{ left: experimentPosition(active, points.length) }}
            />
          )}
          {metrics.map(metric => candidates.map(({ runId, value, index }) => {
            const reading = value?.[metric.key]
            return reading == null ? null : (
              <span
                key={`${metric.key}-${runId}-${index}`}
                className={'fpga-measurements-point' + (index === active ? ' is-current' : '')}
                data-metric={metric.key}
                style={{
                  '--x': experimentPosition(index, points.length),
                  '--y': position(metric, reading),
                } as CSSProperties}
              />
            )
          }))}
        </div>
        <div className="fpga-measurements-axis" aria-hidden={!series}>
          {series ? <span className="fpga-measurements-axis-label">Experiments <span aria-hidden="true">→</span></span> : labels.map((number, index) => (
            <span
              key={number}
              className="fpga-measurements-tick"
              data-current={active === index}
              data-endpoint={index === 0 || index === labels.length - 1}
              data-phone-tick={(index % 4 === 0 && Math.abs(index - active) > 2) ||
                (index === labels.length - 2 && active === labels.length - 1)}
              style={{ left: experimentPosition(index, points.length) }}
            >
              {number === 'Baseline' ? 'B' : number}
            </span>
          ))}
        </div>
      </div>
      <div className="fpga-measurements-sr">
        <table>
          <caption>{series?.caption ?? originalCaption}</caption>
          <thead>
            <tr>
              <th scope="col">Run</th>
              {metrics.map(metric => <th scope="col" key={metric.key}>{metric.label} ({metric.unit})</th>)}
            </tr>
          </thead>
          <tbody>
            {candidates.map(({ label, value, index }) => (
              <tr key={labels[index]}>
                <th scope="row">{labelFor(index)}, {label}</th>
                {metrics.map(metric => <td key={metric.key}>{value ? format(metric, value) : '—'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}
