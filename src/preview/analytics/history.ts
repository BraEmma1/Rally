import { dateIn } from '../operationsModel'
import type { DepartmentWorkspace } from '../departments/model'

export interface Cohort {
  eventId: string
  date: string
  category: string
  age: string
  gender: string
  country: string
  source: string
  registrations: number
  attended: number
  sessionParticipants: number
  networked: number
}
export interface PartnerSample {
  eventId: string
  name: string
  package: string
  active: boolean
  financeRevenueId?: string
  exhibits: boolean
  obligations: { label: string; fulfilled: boolean }[]
}
export interface Evaluation {
  eventId: string
  responses: number
  rating: number
  feedback: string
}
export interface AnalyticsHistory {
  cohorts: Cohort[]
  partners: PartnerSample[]
  evaluations: Evaluation[]
}

export const emptyHistory = (): AnalyticsHistory => ({ cohorts: [], partners: [], evaluations: [] })

export function createHistory({ events }: DepartmentWorkspace): AnalyticsHistory {
  const [summit, market, showcase] = events
  const groups = [
    ['Industry professional', '25–34', 'Women', 'Direct', 'Ghana'],
    ['Founder', '35–44', 'Men', 'Partner referral', 'Nigeria'],
    ['Student', '18–24', 'Women', 'Social campaign', 'Ghana'],
    ['Community member', '45+', 'Undisclosed', 'Email campaign', 'Côte d’Ivoire'],
    ['Industry professional', '35–44', 'Men', 'Direct', 'Ghana'],
    ['Founder', '25–34', 'Nonbinary', 'Partner referral', 'Kenya'],
  ]
  const cohorts = events.flatMap((event, index) => Array.from({ length: 6 }, (_, week) => week).flatMap((week) =>
    groups.map(([category, age, gender, source, country], group) => {
      const registrations = 3 + week + group - index + ((group + week) % 3) * 2
      const attended = Math.round(registrations * (0.65 + ((group + index) % 4) * 0.07))
      return {
        eventId: event.id, date: dateIn(-41 + week * 7 + index * 2), category, age, gender, source, country, registrations, attended,
        sessionParticipants: Math.round(attended * (0.62 + index * 0.06)),
        networked: Math.round(attended * (0.48 + (group % 3) * 0.08)),
      }
    })))
  const partners: PartnerSample[] = [
    { eventId: summit.id, name: 'Akoma Enterprise Fund', package: 'Headline partner', active: true, financeRevenueId: 'finance-revenue-sponsor', exhibits: true,
      obligations: [{ label: 'Main-stage branding', fulfilled: true }, { label: 'Opening address slot', fulfilled: false }] },
    { eventId: summit.id, name: 'Adinkra Founders Network', package: 'Supporting partner', active: true, exhibits: false,
      obligations: [{ label: 'Sponsor mention in event bulletin', fulfilled: false }] },
    { eventId: market.id, name: 'Tema Makers Cooperative', package: 'Community partner', active: true, exhibits: true,
      obligations: [{ label: 'Exhibitor booth location', fulfilled: true }, { label: 'Post-event attendance summary', fulfilled: false }] },
    { eventId: market.id, name: 'Coastline Design Guild', package: 'Exhibitor', active: true, exhibits: true, obligations: [] },
    { eventId: showcase.id, name: 'Aburi Creative Trust', package: 'Supporting partner', active: true, financeRevenueId: 'finance-revenue-showcase', exhibits: true,
      obligations: [{ label: 'Gallery signage credit', fulfilled: false }] },
    { eventId: showcase.id, name: 'Accra Prototype Collective', package: 'Exhibitor', active: false, exhibits: true, obligations: [] },
  ]
  return {
    cohorts, partners,
    evaluations: [
      { eventId: summit.id, responses: 192, rating: 4.4, feedback: 'High interest in founder roundtables. Expand check-in capacity at peak arrival.' },
      { eventId: market.id, responses: 135, rating: 4.2, feedback: 'Attendees valued the maker demos. Improve wayfinding between stalls.' },
      { eventId: showcase.id, responses: 96, rating: 4.5, feedback: 'Attendees praised the exhibitions. Collect more feedback from first-time visitors.' },
    ],
  }
}
