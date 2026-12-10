import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { SheetDialog } from '@/components/organizer/SheetDialog'
import { validateDepartmentName, type Department, type DepartmentFields, type PreviewPerson } from './model'

const focusable = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]'

function DialogContents({ children }: { children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const dialog = content.current?.closest<HTMLElement>('[role="dialog"]')
    if (!dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    function top() {
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      return dialogs[dialogs.length - 1] === dialog
    }
    const targets = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusable))
      .filter((item) => item.getAttribute('aria-hidden') !== 'true' && item.tabIndex >= 0 && item.getClientRects().length)
    // Initial focus waits a frame for the dialog to lay out. Someone who has already
    // focused a field inside it by then keeps that focus: moving it would send their
    // next keystrokes (or an automated fill's text) into a different field.
    const frame = requestAnimationFrame(() => {
      if (top() && !dialog.contains(document.activeElement)) {
        (dialog.querySelector<HTMLElement>('[data-preview-focus]') ?? targets()[0])?.focus()
      }
    })
    function keepFocus(event: KeyboardEvent) {
      if (event.key !== 'Tab' || !top()) return
      const items = targets()
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const active = document.activeElement
      if (!items.some((item) => item === active) || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next.focus()
      }
    }
    document.addEventListener('keydown', keepFocus)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', keepFocus)
      requestAnimationFrame(() => {
        // Only a dialog that has really closed hands focus back. When the effect is
        // merely re-run (React StrictMode runs effects twice), the dialog is still on
        // screen and someone may already be typing in it.
        if (dialog.isConnected) return
        if (opener?.isConnected) opener.focus()
        else if (document.activeElement === document.body) {
          document.getElementById('department-heading')?.focus()
        }
      })
    }
  }, [])
  return <div ref={content}>{children}</div>
}

export function PreviewSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <SheetDialog title={title} onClose={onClose}><DialogContents>{children}</DialogContents></SheetDialog>
}

const buttons = 'flex flex-wrap justify-end gap-2'

interface SaveFeedback { busy?: boolean; saveError?: string }

export function DepartmentConfirm({ title, text, action, onClose, onConfirm, danger = true, busy, saveError }: SaveFeedback & {
  title: string; text: string; action: string; onClose: () => void; onConfirm: () => void; danger?: boolean
}) {
  return (
    <PreviewSheet title={title} onClose={onClose}>
      <p className="mb-5 break-words text-sm leading-relaxed text-gray-600">{text}</p>
      {saveError && <p role="alert" className="mb-3 text-sm text-error-700">{saveError}</p>}
      <div className={buttons}>
        <Button data-preview-focus size="lg" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button size="lg" variant={danger ? 'danger' : 'primary'} disabled={busy} onClick={onConfirm}>{action}</Button>
      </div>
    </PreviewSheet>
  )
}

const blank = { name: '', description: '', responsibilities: '' }

export function DepartmentForm({ department, departments, onClose, onSave, busy, saveError }: SaveFeedback & {
  department?: Department
  departments: Department[]
  onClose: () => void
  onSave: (fields: DepartmentFields) => void
}) {
  const input = useId()
  const initial = department ?? blank
  const [fields, setFields] = useState<DepartmentFields>({
    name: initial.name, description: initial.description, responsibilities: initial.responsibilities,
  })
  const [error, setError] = useState<string | null>(null)
  const [discard, setDiscard] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const dirty = fields.name !== initial.name || fields.description !== initial.description ||
    fields.responsibilities !== initial.responsibilities

  function close() {
    if (busy) return
    if (dirty) setDiscard(true)
    else onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const validation = validateDepartmentName(departments, fields.name, department?.id ?? '')
    if (validation) {
      setError(validation)
      nameInput.current?.focus()
      return
    }
    onSave(fields)
  }

  return (
    <>
      <PreviewSheet title={department ? 'Edit department' : 'New department'} onClose={close}>
        <form noValidate onSubmit={submit} className="space-y-4">
          <div>
            <Label htmlFor={input + '-name'}>Department name <span className="text-error-600" aria-hidden="true">*</span></Label>
            <Input id={input + '-name'} ref={nameInput} data-preview-focus required maxLength={120}
              value={fields.name} aria-invalid={!!error} aria-describedby={error ? input + '-error' : undefined}
              placeholder="e.g. Event Operations"
              onChange={(event) => { setFields({ ...fields, name: event.target.value }); setError(null) }} />
            {error && <p role="alert" id={input + '-error'} className="mt-1 text-sm text-error-700">{error}</p>}
          </div>
          <div>
            <Label htmlFor={input + '-description'}>Description</Label>
            <Textarea id={input + '-description'} rows={2} maxLength={240} value={fields.description}
              onChange={(event) => setFields({ ...fields, description: event.target.value })}
              placeholder="Briefly describe the department" />
          </div>
          <div>
            <Label htmlFor={input + '-responsibilities'}>Responsibilities</Label>
            <Textarea id={input + '-responsibilities'} rows={3} maxLength={2000} value={fields.responsibilities}
              onChange={(event) => setFields({ ...fields, responsibilities: event.target.value })}
              placeholder="List the responsibilities this department owns" />
          </div>
          {saveError && <p role="alert" className="text-sm text-error-700">{saveError}</p>}
          <div className={buttons}>
            <Button type="button" size="lg" variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
            <Button type="submit" size="lg" disabled={busy}>{department ? 'Save changes' : 'Create department'}</Button>
          </div>
        </form>
      </PreviewSheet>
      {discard && <DepartmentConfirm title="Discard unsaved changes?"
        text="The changes in this form will be lost." action="Discard changes"
        onClose={() => setDiscard(false)} onConfirm={onClose} />}
    </>
  )
}

export function DepartmentPicker({ kind, options, onSave, onClose, busy, saveError }: SaveFeedback & {
  kind: 'members' | 'events'
  options: { id: string; name: string; description: string }[]
  onSave: (ids: string[], responsibility: string) => void
  onClose: () => void
}) {
  const label = useId()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [responsibility, setResponsibility] = useState('')
  const members = kind === 'members'
  const title = members ? 'Add members' : 'Assign events'
  const visible = options.filter((option) => option.name.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <PreviewSheet title={title} onClose={onClose}>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault()
        if (!busy && selected.length) onSave(selected, responsibility)
      }}>
        <div>
          <Label htmlFor={label}>Search {members ? 'organization members' : 'eligible events'}</Label>
          <Input id={label} data-preview-focus type="search" value={query}
            onChange={(event) => setQuery(event.target.value)} placeholder={members ? 'Search by name' : 'Search by event name'} />
        </div>
        {visible.length ? (
          <fieldset className="max-h-56 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
            <legend className="sr-only">Eligible {kind}</legend>
            {visible.map((option) => (
              <label key={option.id} className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-gray-50">
                <input type="checkbox" checked={selected.includes(option.id)}
                  onChange={(event) => setSelected(event.target.checked
                    ? [...selected, option.id] : selected.filter((id) => id !== option.id))}
                  className="h-4 w-4 shrink-0 rounded border-gray-300 text-primary-600 focus:ring-primary-600" />
                <span className="min-w-0 break-words">
                  <span className="block font-medium text-gray-900">{option.name}</span>
                  <span className="block text-xs text-gray-600">{option.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : <p className="rounded-lg border border-gray-100 bg-gray-50 p-4 text-sm text-gray-600">
          {options.length ? 'No matches. Try another search.' : 'No eligible ' + kind + ' are available.'}
        </p>}
        {members && <div>
          <Label htmlFor={label + '-responsibility'}>Responsibility for selected members (optional)</Label>
          <Input id={label + '-responsibility'} value={responsibility} maxLength={160}
            onChange={(event) => setResponsibility(event.target.value)} />
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-gray-600" aria-live="polite">{selected.length} selected</span>
          {saveError && <p role="alert" className="text-sm text-error-700">{saveError}</p>}
          <div className={buttons}>
            <Button type="button" size="lg" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" size="lg" disabled={busy || !selected.length}>{title}</Button>
          </div>
        </div>
      </form>
    </PreviewSheet>
  )
}

export function LeadForm({ people, lead, onSave, onClose, busy, saveError }: SaveFeedback & {
  people: PreviewPerson[]
  lead?: PreviewPerson
  onSave: (personId: string | null) => void
  onClose: () => void
}) {
  const label = useId()
  const [personId, setPersonId] = useState(lead?.id ?? '')
  const [confirm, setConfirm] = useState(false)
  const candidate = people.find((person) => person.id === personId)
  const changed = (lead?.id ?? '') !== personId
  return (
    <>
      <PreviewSheet title="Manage department lead" onClose={onClose}>
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault()
          if (!busy && changed) {
            if (lead) setConfirm(true)
            else onSave(candidate?.id ?? null)
          }
        }}>
          <p className="text-sm text-gray-600">Choose an assigned member. Department leadership does not change organization or event permissions.</p>
          <div>
            <Label htmlFor={label}>Department lead</Label>
            <Select id={label} data-preview-focus value={personId} onChange={(event) => setPersonId(event.target.value)}>
              <option value="">Unassigned</option>
              {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </Select>
          </div>
          {saveError && !confirm && <p role="alert" className="text-sm text-error-700">{saveError}</p>}
          <div className={buttons}>
            <Button type="button" size="lg" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" size="lg" disabled={busy || !changed}>Save lead</Button>
          </div>
        </form>
      </PreviewSheet>
      {confirm && lead && <DepartmentConfirm
        title={candidate ? 'Replace department lead?' : 'Remove department lead?'}
        text={candidate ? candidate.name + ' will replace ' + lead.name + '. Both remain in the department.'
          : lead.name + ' will remain a department member and the lead position will be unassigned.'}
        action={candidate ? 'Replace lead' : 'Remove lead'} danger={!candidate}
        busy={busy} saveError={saveError} onClose={() => { if (!busy) setConfirm(false) }} onConfirm={() => onSave(candidate?.id ?? null)} />}
    </>
  )
}
