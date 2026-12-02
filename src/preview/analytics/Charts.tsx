import { useEffect, useRef } from 'react'
import { Empty } from '../operationsUI'
import { integer } from './model'

interface Point { label: string; first: number; second: number }

export function TrendChart({ points, labels, title }: { points: Point[]; labels: [string, string]; title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    if (!element || !points.length) return
    const context = element.getContext('2d')
    if (!context) return
    const draw = () => {
      const width = element.clientWidth
      const height = element.clientHeight
      const density = window.devicePixelRatio || 1
      element.width = width * density
      element.height = height * density
      context.scale(density, density)
      const left = 38
      const bottom = height - 25
      const right = Math.max(left + 1, width - 24)
      const maximum = Math.max(4, Math.ceil(Math.max(...points.flatMap((row) => [row.first, row.second])) / 4) * 4)
      const x = (index: number) => points.length === 1 ? (left + right) / 2 : left + (right - left) * index / (points.length - 1)
      const y = (value: number) => bottom - (bottom - 14) * value / maximum
      context.font = '11px system-ui'
      context.fillStyle = '#475569'
      for (let i = 0; i <= 4; i++) {
        const value = maximum * i / 4
        context.beginPath()
        context.strokeStyle = '#e2e8f0'
        context.moveTo(left, y(value))
        context.lineTo(right, y(value))
        context.stroke()
        context.textAlign = 'right'
        context.fillText(String(value), left - 5, y(value) + 3)
      }
      const stride = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor((right - left) / 60))))
      points.forEach((row, index) => {
        if (index % stride !== 0) return
        context.textAlign = 'center'
        context.fillText(row.label, x(index), height - 6)
      })
      for (const [key, color] of [['first', '#0a66c2'], ['second', '#087c66']] as const) {
        context.beginPath()
        context.strokeStyle = color
        context.lineWidth = 2
        points.forEach((row, index) => {
          if (index === 0) context.moveTo(x(index), y(row[key]))
          else context.lineTo(x(index), y(row[key]))
        })
        context.stroke()
        context.fillStyle = color
        points.forEach((row, index) => {
          context.beginPath()
          context.arc(x(index), y(row[key]), 3, 0, Math.PI * 2)
          context.fill()
        })
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(element)
    draw()
    return () => observer.disconnect()
  }, [points])

  if (!points.length) return <Empty>No registration cohorts match the selected dates.</Empty>
  return <figure>
    <figcaption className="mb-2 flex flex-wrap gap-4 text-sm text-gray-700">
      {labels.map((label, i) => <span key={label} className="flex items-center gap-2"><span aria-hidden="true"
        className={'h-2.5 w-2.5 rounded-full ' + (i ? 'bg-[#087c66]' : 'bg-primary-600')} />{label}</span>)}
    </figcaption>
    <canvas ref={canvas} role="img" aria-label={title} className="block h-52 w-full" />
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-primary-700">View chart data</summary>
      <div className="mt-2 max-h-52 overflow-auto">
        <table aria-label={title + ' data'} className="w-full text-left">
          <thead><tr><th scope="col" className="py-1">Cohort date</th>{labels.map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-gray-100">{points.map((row) => <tr key={row.label}>
            <th scope="row" className="py-1 font-normal">{row.label}</th><td>{integer(row.first)}</td><td>{integer(row.second)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </figure>
}

export function ComparisonBars({ rows, labels, format }: {
  rows: Point[]
  labels: [string, string]
  format: (value: number) => string
}) {
  const max = Math.max(0, ...rows.flatMap((row) => [row.first, row.second]))
  if (!max) return <Empty>No amounts to compare for the selected filters.</Empty>
  return <ul className="space-y-4">{rows.map((row) => <li key={row.label} className="space-y-1 text-sm">
    <p className="font-medium">{row.label}</p>
    {[row.first, row.second].map((value, index) => <div key={labels[index]} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-2">
      <span className="text-gray-600">{labels[index]}</span>
      <div aria-hidden="true" className="h-2 rounded-full bg-gray-100">
        <div className={'h-2 rounded-full ' + (index ? 'bg-[#087c66]' : 'bg-primary-600')} style={{ width: value / max * 100 + '%' }} />
      </div>
      <span className="tabular-nums">{format(value)}</span>
    </div>)}
  </li>)}</ul>
}
