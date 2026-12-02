import { PreviewLink } from '../previewRouting'
import { eventName, eventPath, linkStyle } from '../operationsUI'
import type { Workspace } from '../operationsModel'
import type { ProcurementAction } from './model'
import { procurementPath } from './paths'

export interface ProcurementProps {
  data: Workspace
  eventId: string
  update: (action: ProcurementAction) => void
  params: URLSearchParams
}

export function EventProcurementLink({ data, id }: { data: Workspace; id: string }) {
  return <PreviewLink to={eventPath(id) + '?tab=procurement'} className={linkStyle}>{eventName(data, id)}</PreviewLink>
}

export function VendorLink({ data, id }: { data: Workspace; id: string }) {
  return <PreviewLink className={linkStyle} to={procurementPath('vendors', '', { vendor: id })}>
    {data.procurement.vendors.find((row) => row.id === id)?.name}
  </PreviewLink>
}
