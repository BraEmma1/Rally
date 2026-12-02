export function procurementPath(section = '', eventId = '', selection?: { request?: string; order?: string; vendor?: string }) {
  const params = new URLSearchParams(eventId ? { event: eventId } : {})
  if (selection) {
    Object.entries(selection).forEach(([key, value]) => { if (value) params.set(key, value) })
  }
  return '/organizer/procurement' + (section ? '/' + section : '') + (params.size ? '?' + params.toString() : '')
}
