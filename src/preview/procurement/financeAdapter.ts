import type { Expense, FinanceState } from '../finance/model'
import type { Workspace } from '../operationsModel'
import { expenseCategory, outstandingAmount } from './model'

export function financeWithPurchases(data: Workspace): FinanceState {
  const purchaseExpenses: Expense[] = data.procurement.orders.flatMap((order) => order.payments.map((payment) => ({
    id: 'purchase-' + order.id + '-' + payment.id,
    eventId: order.eventId, departmentId: order.departmentId, category: expenseCategory[order.category],
    description: order.number + ' · ' + order.title, amount: payment.amount, date: payment.date,
    personId: payment.personId, purchaseOrderId: order.id,
  })))
  const purchaseCommitments = data.procurement.orders.map((order) => ({
    eventId: order.eventId, departmentId: order.departmentId, category: expenseCategory[order.category],
    description: order.number + ' · ' + order.title, amount: outstandingAmount(order),
  })).filter((row) => row.amount > 0)
  return {
    ...data.finance,
    expenses: [...data.finance.expenses, ...purchaseExpenses],
    purchaseCommitments,
  }
}
