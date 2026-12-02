import { dateIn } from '../operationsModel'
import type { DepartmentWorkspace } from '../departments/model'
import type { FinanceState } from './model'

export function createFinance({ events, departments, people }: DepartmentWorkspace): FinanceState {
  const summit = events[0].id
  const market = events[1].id
  const showcase = events[2].id
  const venue = departments[0].id
  const marketing = departments[1].id
  const design = departments[2].id
  const guest = departments[3].id
  const finance = departments[4].id
  const production = departments[5].id
  const manager = people[0].id
  const staff = people[1].id
  const pesewas = (cedis: number) => cedis * 100
  const yesterday = dateIn(-1)
  return {
    budgets: [
      { eventId: summit, total: pesewas(140000), personId: manager, allocations: [
        { departmentId: venue, category: 'Venue', amount: pesewas(58000) },
        { departmentId: production, category: 'Production', amount: pesewas(35000) },
        { departmentId: marketing, category: 'Marketing', amount: pesewas(18000) },
        { departmentId: guest, category: 'Hospitality', amount: pesewas(16000) },
      ] },
      { eventId: market, total: pesewas(42000), personId: manager, allocations: [
        { departmentId: venue, category: 'Venue', amount: pesewas(21000) },
        { departmentId: production, category: 'Production', amount: pesewas(11500) },
      ] },
    ],
    expenses: [
      { id: 'finance-expense-venue', eventId: summit, departmentId: venue, personId: manager, category: 'Venue', description: 'Conference venue deposit', amount: pesewas(28000), date: dateIn(-20) },
      { id: 'finance-expense-artwork', eventId: summit, departmentId: marketing, personId: people[2].id, category: 'Marketing', description: 'Launch campaign artwork', amount: pesewas(4800), date: dateIn(-6) },
      { id: 'finance-expense-market', eventId: market, departmentId: venue, personId: manager, category: 'Venue', description: 'Market hall reservation', amount: pesewas(12000), date: dateIn(-12) },
      { id: 'finance-expense-catering', requestId: 'finance-request-catering', eventId: summit, departmentId: guest,
        personId: manager, category: 'Hospitality', description: 'Speaker reception deposit', amount: pesewas(3600), date: yesterday },
    ],
    requests: [
      { id: 'finance-request-print', eventId: summit, departmentId: venue, personId: staff, category: 'Venue',
        description: 'Print check-in badges and desk signs', amount: pesewas(2100), date: yesterday, status: 'Pending' },
      { id: 'finance-request-showcase', eventId: showcase, departmentId: design, personId: people[4].id, category: 'Production',
        description: 'Prototype exhibition panels', amount: pesewas(6500), date: yesterday, status: 'Pending' },
      { id: 'finance-request-av', eventId: summit, departmentId: production, personId: people[3].id, category: 'Production',
        description: 'Reserve stage sound equipment', amount: pesewas(18500), date: dateIn(-3), status: 'Approved',
        reviewerId: manager, comment: 'Quote confirmed with the venue. Record the payment after the invoice is settled.' },
      { id: 'finance-request-catering', eventId: summit, departmentId: guest, personId: people[13].id, category: 'Hospitality',
        description: 'Speaker reception deposit', amount: pesewas(3600), date: dateIn(-4), status: 'Approved',
        reviewerId: manager, comment: 'Approved at the confirmed guest count.' },
      { id: 'finance-request-upgrade', eventId: market, departmentId: production, personId: people[3].id, category: 'Production',
        description: 'Upgrade the stage lighting package', amount: pesewas(7400), date: dateIn(-5), status: 'Rejected',
        reviewerId: manager, comment: 'Use the lighting included in the venue package.' },
    ],
    revenue: [
      { id: 'finance-revenue-sponsor', eventId: summit, departmentId: finance, personId: people[5].id, source: 'Sponsorship', description: 'Summit headline sponsorship', amount: pesewas(60000), date: dateIn(-8), status: 'Received' },
      { id: 'finance-revenue-tickets', eventId: summit, departmentId: finance, personId: manager, source: 'Ticket sales', description: 'Early-bird ticket revenue', amount: pesewas(24500), date: yesterday, status: 'Received' },
      { id: 'finance-revenue-exhibitors', eventId: market, departmentId: finance, personId: people[5].id, source: 'Other income', description: 'Exhibitor booth fees', amount: pesewas(26000), date: dateIn(14), status: 'Expected' },
      { id: 'finance-revenue-showcase', eventId: showcase, departmentId: finance, personId: people[5].id, source: 'Sponsorship', description: 'Showcase supporting sponsor', amount: pesewas(30000), date: dateIn(30), status: 'Expected' },
    ],
  }
}
