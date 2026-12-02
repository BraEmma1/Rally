import { useId, type ReactNode } from 'react'
import { Label, Select } from '@/components/ui/Input'
import { PreviewLink } from '../previewRouting'
import { departmentPath, eventPath, linkStyle, personPath } from '../operationsUI'
import type { Workspace } from '../operationsModel'
import type { FinanceAction } from './model'

export interface FinanceProps {
  data: Workspace
  eventId: string
  update: (action: FinanceAction) => void
}

export function financePath(section = '', eventId = '') {
  return '/organizer/finance' + (section ? '/' + section : '') + (eventId ? '?event=' + encodeURIComponent(eventId) : '')
}

export function Choice({ label, name, items, initial = '', onChange, placeholder, disabled }: {
  label: string
  name: string
  items: { id: string; name: string }[]
  initial?: string
  onChange?: (value: string) => void
  placeholder?: string
  disabled?: boolean
}) {
  const id = useId()
  return <div className="min-w-0">
    <Label htmlFor={id}>{label}</Label>
    <Select id={id} name={name} defaultValue={initial} disabled={disabled} required
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}>
      <option value="">{placeholder ?? 'Select ' + label.toLowerCase()}</option>
      {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </Select>
  </div>
}

export const options = (values: readonly string[]) => values.map((name) => ({ id: name, name }))

export function FinanceTable({ label, headers, rows }: { label: string; headers: string[]; rows: { id: string; cells: ReactNode[] }[] }) {
  return <div className="overflow-x-auto">
    <table aria-label={label} className="w-full text-left text-sm">
      <thead><tr className="border-b border-gray-200 bg-gray-50 text-gray-600">{headers.map((item) =>
        <th scope="col" key={item} className="whitespace-nowrap px-3 py-2 font-medium">{item}</th>)}</tr></thead>
      <tbody className="divide-y divide-gray-100">{rows.map(({ id, cells }) => <tr key={id}>
        {cells.map((cell, index) => index === 0
          ? <th scope="row" key={index} className="min-w-32 px-3 py-3 font-medium text-gray-900">{cell}</th>
          : <td key={index} className="px-3 py-3 text-gray-700">{cell}</td>)}
      </tr>)}</tbody>
    </table>
  </div>
}

export function EventLink({ data, id }: { data: Workspace; id: string }) {
  return <PreviewLink className={linkStyle} to={eventPath(id) + '?tab=finance'}>{data.events.find((event) => event.id === id)?.name}</PreviewLink>
}

export function DepartmentLink({ data, id }: { data: Workspace; id: string }) {
  return <PreviewLink className={linkStyle} to={departmentPath(id)}>{data.departments.find((department) => department.id === id)?.name}</PreviewLink>
}

export function StaffLink({ data, id }: { data: Workspace; id: string }) {
  return <PreviewLink className={linkStyle} to={personPath(id)}>{data.people.find((person) => person.id === id)?.name}</PreviewLink>
}
