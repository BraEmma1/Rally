import { money } from '@/lib/financeMetrics'
import type { ProcurementActivity, ProcurementWorkspace } from '@/lib/procurement'
import { FinanceTable } from '@/preview/finance/ui'
import { Empty } from '@/preview/operationsUI'
import { personName, shortDate } from './procurementUI'

const entityLabels: Record<ProcurementActivity['entity'], string> = {
  supplier: 'Supplier', request: 'Request', quote: 'Quotation', decision: 'Decision', order: 'Purchase order',
  delivery: 'Delivery', payment: 'Supplier payment',
}
const actionLabels: Record<string, string> = {
  created: 'Created', updated: 'Updated', activated: 'Reactivated', deactivated: 'Deactivated', submitted: 'Submitted',
  corrected: 'Corrected', voided: 'Voided', selected: 'Quotation selected', approved: 'Approved', rejected: 'Rejected',
  superseded: 'Approval withdrawn', reopened: 'Reopened', ordered: 'Ordered', issued: 'Issued', cancelled: 'Cancelled',
  closed: 'Closed', recorded: 'Recorded',
}

const field = (row: ProcurementActivity, key: string) => (row.after?.[key] ?? row.before?.[key]) as string | number | undefined

// What the history entry is about, from the record it saved.
export function activityText(data: ProcurementWorkspace, row: ProcurementActivity) {
  const label = entityLabels[row.entity]
  switch (row.entity) {
    case 'supplier': return label + ' · ' + (field(row, 'name') ?? '')
    case 'request': return label + ' · ' + (field(row, 'title') ?? '')
    case 'order': return label + ' · ' + [field(row, 'number'), field(row, 'title')].filter(Boolean).join(' · ')
    case 'quote': {
      const supplier = data.suppliers.find((item) => item.id === field(row, 'supplier_id'))?.name
      const total = field(row, 'total_amount')
      return label + (supplier ? ' · ' + supplier : '') + (total !== undefined ? ' · ' + money(Number(total)) : '')
    }
    case 'decision': {
      const decision = field(row, 'decision')
      const total = field(row, 'total_amount')
      return label + (decision ? ' · ' + decision : '') + (total !== undefined && total !== null ? ' · ' + money(Number(total)) : '')
    }
    case 'delivery': return label + ' · ' + (field(row, 'quantity') ?? '') + ' units'
    case 'payment': return label + ' · ' + money(Number(field(row, 'amount') ?? 0))
  }
}

export function ProcurementHistory({ data, rows, label = 'Procurement history' }: {
  data: ProcurementWorkspace; rows: ProcurementActivity[]; label?: string
}) {
  if (!rows.length) return <Empty>No history yet.</Empty>
  return <FinanceTable label={label} headers={['When', 'Record', 'Action', 'By', 'Reason or comment']}
    rows={rows.map((row) => ({ id: row.id, cells: [
      <span className="whitespace-nowrap">{shortDate(row.at)} {row.at.slice(11, 16)}</span>,
      <span className="break-words">{activityText(data, row)}</span>,
      actionLabels[row.action] ?? row.action, personName(data, row.actorId),
      row.reason ? <span className="whitespace-pre-wrap break-words">{row.reason}</span> : <span className="text-gray-500">—</span>,
    ] }))} />
}
