import type { DepartmentWorkspace } from '../departments/model'
import { dateIn } from '../operationsModel'
import { services, type Order, type ProcurementRequest, type ProcurementState, type Quote } from './model'

export function createProcurement({ events, departments, people }: DepartmentWorkspace): ProcurementState {
  const vendors = [
    ['Osu Table Catering', 'Accra', 'Efua Agyapong'],
    ['Labadi Stage and Sound', 'Accra', 'Kwabena Adu'],
    ['Adom Conference Centre', 'Tema', 'Aba Mensimah'],
    ['Asafo Print Studio', 'Kumasi', 'Kofi Osei'],
    ['Akwaba Brand Works', 'Accra', 'Mavis Asante'],
    ['Nkyinkyim Event Security', 'Tema', 'Samuel Owusu'],
    ['Jamestown Frame Studio', 'Accra', 'Abena Darko'],
    ['Tema Route Logistics', 'Tema', 'Daniel Quaye'],
    ['Kantamanto Event Audio', 'Accra', 'Emmanuel Tetteh'],
    ['Aburi Garden Kitchens', 'Aburi', 'Akosua Boakye'],
  ].map(([name, city, contact], i) => ({
    id: 'sample-supplier-' + i, name, city, contact, email: 'sales-' + (i + 1) + '@suppliers.example.test',
    phone: '+233 000 000 ' + String(101 + i), category: services[i < 8 ? i : i === 8 ? 1 : 0], active: true,
  }))

  const market = events[1].id
  const summit = events[0].id
  const showcase = events[2].id
  const lead = people[0].id
  const requests: ProcurementRequest[] = [{
    id: 'sample-procurement-market', title: 'Transport modular vendor stalls', eventId: market,
    departmentId: departments[0].id, category: 'Logistics', quantity: 12, estimatedCost: 680000,
    requiredDate: dateIn(4), instructions: 'Deliver stall kits to the unloading bay in two batches.',
    personId: people[1].id, status: 'Approved', reviewerId: lead, comment: 'Confirmed access with the venue team.',
    selectedQuoteId: 'sample-quote-market',
  }, {
    id: 'sample-procurement-catering', title: 'Provide boxed lunches for summit volunteers', eventId: summit,
    departmentId: departments[3].id, category: 'Catering', quantity: 90, estimatedCost: 550000,
    requiredDate: dateIn(7), instructions: 'Include 15 vegetarian boxes and label dietary information.',
    personId: people[13].id, status: 'Approved', reviewerId: lead, comment: 'Headcount confirmed.',
  }, {
    id: 'sample-procurement-branding', title: 'Supply sponsor wayfinding boards', eventId: showcase,
    departmentId: departments[2].id, category: 'Branding', quantity: 8, estimatedCost: 320000,
    requiredDate: dateIn(28), instructions: 'Use reusable mounting hardware.',
    personId: people[4].id, status: 'Pending',
  }]
  const quotes: Quote[] = [{
    id: 'sample-quote-market', requestId: requests[0].id, vendorId: vendors[7].id, total: 600000,
    deliveryDate: dateIn(3), terms: 'Deposit on confirmation, balance after delivery.',
  }, {
    id: 'sample-quote-lunch-a', requestId: requests[1].id, vendorId: vendors[0].id, total: 495000,
    deliveryDate: dateIn(7), terms: 'Pay on delivery.',
  }, {
    id: 'sample-quote-lunch-b', requestId: requests[1].id, vendorId: vendors[9].id, total: 525000,
    deliveryDate: dateIn(6), terms: '25% deposit, balance within 7 days.',
  }]
  const order: Order = {
    id: 'sample-purchase-order-market', number: 'PO-001', requestId: requests[0].id, quoteId: quotes[0].id,
    vendorId: vendors[7].id, eventId: market, departmentId: departments[0].id, category: 'Logistics',
    personId: lead, title: requests[0].title, total: quotes[0].total, quantity: 12, date: dateIn(-7),
    deliveryDate: quotes[0].deliveryDate, terms: quotes[0].terms,
    deliveries: [{ id: 'sample-delivery-market', quantity: 5, personId: lead, date: dateIn(-1), note: 'First batch checked in.' }],
    payments: [{ id: 'sample-payment-market', amount: 200000, personId: lead, date: dateIn(-6), note: 'Booking deposit.' }],
  }
  return { vendors, requests, quotes, orders: [order] }
}
