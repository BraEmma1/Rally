import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { PreviewLink as Link } from './previewRouting'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Label, Textarea } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import type { Submission, Task } from './operationsModel'
import { dateLabel, Empty, eventName, linkStyle, paths, personName, personPath, rowStyle, Section, submissionPath, taskPath, toggleStyle } from './operationsUI'
import type { TaskViewProps } from './TasksPreview'

const queues = ['Pending', 'Approved', 'Changes Requested'] as const

type ApprovalProps = Pick<TaskViewProps, 'data' | 'operate'> & {
  live?: { pending: boolean; error: string; canReview: (task: Task) => boolean }
}

export default function ApprovalsPreview(props: ApprovalProps) {
  const { submissionId } = useParams()
  const [queue, setQueue] = useState<Submission['status']>('Pending')
  const { data } = props
  if (submissionId) {
    const submission = data.submissions.find((item) => item.id === submissionId)
    const task = data.tasks.find((item) => item.id === submission?.taskId)
    return submission && task ? <SubmissionDetail key={submission.id + data.personId} {...props} submission={submission} task={task} />
      : <Empty>{props.live ? 'Submission unavailable or access denied.' : 'Submission unavailable.'} <Link to={paths.approvals} className={linkStyle}>Return to Approvals</Link></Empty>
  }
  const submissions = data.submissions.filter((item) => item.status === queue)
  return <div className="space-y-5">
    <PageHeader title="Approvals" description="Review submitted work and track review decisions." />
    <div className="flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-white p-1" role="group" aria-label="Approval queue">
      {queues.map((item) => <button key={item} type="button" className={toggleStyle(queue === item)} aria-pressed={queue === item}
        onClick={() => setQueue(item)}>{item} <span className="ml-2 text-gray-500">{data.submissions.filter((row) => row.status === item).length}</span></button>)}
    </div>
    <Section title={queue === 'Changes Requested' ? queue : queue + ' submissions'}>
      {!submissions.length && <Empty>No submissions in this queue.</Empty>}
      <ul className="divide-y divide-gray-100">{submissions.map((item) => {
        const task = data.tasks.find((row) => row.id === item.taskId)
        if (!task) return null
        return <li className={rowStyle} key={item.id}>
          <div><Link className={linkStyle} to={submissionPath(item.id)}>{task.title}</Link>
            <p className="text-sm text-gray-600">{personName(data, item.personId)} · {eventName(data, task.eventId)}</p></div>
          <time className="text-sm text-gray-600" dateTime={item.at}>{item.version ? 'Version ' + item.version + ' · ' : ''}{dateLabel(item.at)}</time>
        </li>
      })}</ul>
    </Section>
  </div>
}

function SubmissionDetail({ data, operate, live, task, submission }: ApprovalProps & { task: Task; submission: Submission }) {
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const pending = submission.status === 'Pending'
  const own = data.personId === submission.personId

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const button = (event.nativeEvent as SubmitEvent).submitter
    const approved = button?.getAttribute('value') === 'approve'
    if (!approved && !feedback.trim()) {
      setError('Enter reviewer comments describing the changes required.')
      return
    }
    setError('')
    if (await operate({ type: 'review', id: task.id, submissionId: submission.id, approved, feedback: feedback.trim() }) === false) return
    setFeedback('')
    setError('')
  }

  return <div className="space-y-5">
    <Link className={linkStyle} to={paths.approvals}>← Approvals</Link>
    <PageHeader title={task.title} description={(submission.version ? 'Version ' + submission.version + ' · ' : '') + 'Submitted on ' + dateLabel(submission.at)}
      actions={<Badge variant={submission.status === 'Approved' ? 'success' : 'warning'}>{submission.status}</Badge>} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title="Submitted work">
        <p className="mb-3 text-sm text-gray-600">Submitted by {live ? personName(data, submission.personId) :
          <Link className={linkStyle} to={personPath(submission.personId)}>{personName(data, submission.personId)}</Link>}</p>
        <p className="whitespace-pre-wrap break-words text-sm">{submission.description}</p>
        <h3 className="mt-4 text-sm font-semibold">{live ? 'Supporting links' : 'Simulated attachments'}</h3>
        {submission.attachments.length ? <ul className="mt-1 list-inside list-disc break-words text-sm text-gray-600">
          {submission.attachments.map((file, index) => <li key={index}>{live && /^https:\/\//.test(file)
            ? <a className={linkStyle} href={file} target="_blank" rel="noopener noreferrer">{file}</a> : file}</li>)}
        </ul> : <Empty>No attachments.</Empty>}
      </Section>
      <Section title={pending ? 'Review submission' : 'Review decision'}>
        {pending && own && <Empty>{live ? 'Another authorized reviewer must review your submission.' : 'Select another sample staff member or department lead to review this submission.'}</Empty>}
        {pending && live && !own && !live.canReview(task) && <Empty>{data.events.some((event) => event.id === task.eventId && event.status === 'Archived')
          ? 'This archived event is read-only.' : 'You do not have permission to review this submission.'}</Empty>}
        {pending && !own && (!live || live.canReview(task)) && <form className="space-y-3" onSubmit={review}>
          <div><Label htmlFor="reviewer-comments">Reviewer comments</Label>
            <Textarea id="reviewer-comments" value={feedback} onChange={(event) => setFeedback(event.target.value)} maxLength={live ? 4000 : undefined} rows={4} /></div>
          {error && <p role="alert" className="text-sm text-error-700">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" value="approve" disabled={live?.pending}>Approve</Button><Button type="submit" value="changes" variant="secondary" disabled={live?.pending}>Request changes</Button>
          </div>
        </form>}
        {!pending && <>
          <p className="text-sm text-gray-600">{personName(data, submission.reviewer)} · {dateLabel(submission.reviewedAt ?? submission.at)}</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm">{submission.feedback || 'No reviewer comments.'}</p>
        </>}
      </Section>
    </div>
    <Section title="Submission history">
      <ul className="divide-y divide-gray-100">{data.submissions.filter((item) => item.taskId === task.id).map((item) => <li className={rowStyle} key={item.id}>
        <Link className={linkStyle} aria-current={item.id === submission.id ? 'page' : undefined} to={submissionPath(item.id)}>{item.version ? 'Version ' + item.version + ' · ' : ''}{dateLabel(item.at)} · {item.status}</Link>
        <span className="text-sm text-gray-600">{personName(data, item.personId)}</span>
      </li>)}</ul>
      <Link className={linkStyle + ' inline-block pt-3'} to={taskPath(task.id)}>Open task</Link>
    </Section>
  </div>
}
