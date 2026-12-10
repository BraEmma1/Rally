import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { demoEntryEnabled, demoPath, departmentPreviewEnabled, departmentsPath, financePath, liveApprovalsEnabled, liveDepartmentsEnabled, liveFinanceEnabled, liveOperationsEnabled, liveProcurementEnabled, liveTasksEnabled, operationsPath, procurementPath, sampleDepartmentsPath, unifiedOrganizerEnabled } from '@/lib/departmentPreview'
import {
  OrganizerProvider,
  useOrganizer,
} from '@/context/OrganizerContext'
import { isProfileComplete } from '@/lib/profile'
import {
  accountHomePath,
  isActiveAttendee,
  isActiveOrganizer,
  isActivePlatformAdmin,
} from '@/lib/routing'
import { ErrorState, Spinner } from '@/components/ui/States'
import AppLayout from '@/components/AppLayout'
import EventModeLayout from '@/components/eventmode/EventModeLayout'
import { EventModeProvider } from '@/context/EventModeContext'
import OrganizerLayout from '@/components/OrganizerLayout'
import SponsorLayout from '@/components/SponsorLayout'
import SponsorHomePage from '@/pages/sponsor/SponsorHomePage'
import SponsorPartnershipsPage from '@/pages/sponsor/SponsorPartnershipsPage'
import PartnerInvitationPage from '@/pages/sponsor/PartnerInvitationPage'
import LoginPage from '@/pages/auth/LoginPage'
import SignUpPage from '@/pages/auth/SignUpPage'
import ForgotPasswordPage from '@/pages/auth/ForgotPasswordPage'
import ResetPasswordPage from '@/pages/auth/ResetPasswordPage'
import AuthCallbackPage from '@/pages/auth/AuthCallbackPage'
import DashboardPage from '@/pages/dashboard/DashboardPage'
import ProfilePage from '@/pages/profile/ProfilePage'
import PublicProfilePage from '@/pages/profile/PublicProfilePage'
import OnboardingPage from '@/pages/onboarding/OnboardingPage'
import ScanQRPage from '@/pages/scan/ScanQRPage'
import ConnectionsPage from '@/pages/connections/ConnectionsPage'
import ConnectionDetailPage from '@/pages/connections/ConnectionDetailPage'
import EventsPage from '@/pages/events/EventsPage'
import EventDetailPage from '@/pages/events/EventDetailPage'
import FollowUpsPage from '@/pages/followups/FollowUpsPage'
import OpportunitiesPage from '@/pages/opportunities/OpportunitiesPage'
import OpportunityDetailPage from '@/pages/opportunities/OpportunityDetailPage'
import MessagesInboxPage from '@/pages/messages/MessagesInboxPage'
import ConversationPage from '@/pages/messages/ConversationPage'
import NotificationsPage from '@/pages/notifications/NotificationsPage'
import EventHomePage from '@/pages/eventmode/EventHomePage'
import EventNetworkPage from '@/pages/eventmode/EventNetworkPage'
import EventProgramPage from '@/pages/eventmode/EventProgramPage'
import EventSpeakersPage from '@/pages/eventmode/EventSpeakersPage'
import SpeakerDetailPage from '@/pages/eventmode/SpeakerDetailPage'
import EventExhibitorsPage from '@/pages/eventmode/EventExhibitorsPage'
import ExhibitorDetailPage from '@/pages/eventmode/ExhibitorDetailPage'
import EventComingSoonPage from '@/pages/eventmode/EventComingSoonPage'
import OrganizationInvitationsPage from '@/pages/organizer/OrganizationInvitationsPage'
import AccountStatusPage from '@/pages/account/AccountStatusPage'
import OrganizerDashboardPage from '@/pages/organizer/OrganizerDashboardPage'
import OrganizationSetupPage from '@/pages/organizer/OrganizationSetupPage'
import OrganizationSettingsPage from '@/pages/organizer/OrganizationSettingsPage'
import TeamPage from '@/pages/organizer/TeamPage'
import MyInvitationsPage from '@/pages/organizer/MyInvitationsPage'
import EventsListPage from '@/pages/organizer/EventsListPage'
import EventFormPage from '@/pages/organizer/EventFormPage'
import OrganizerEventDetailPage from '@/pages/organizer/EventDetailPage'
import PartnerDetailPage from '@/pages/organizer/PartnerDetailPage'
import PeoplePage from '@/pages/organizer/PeoplePage'
import PartnersPage from '@/pages/organizer/PartnersPage'
import OrganizationPartnerPage from '@/pages/organizer/OrganizationPartnerPage'
import MarketingHomePage from '@/pages/MarketingHomePage'

// The admin workspace is its own chunk: only platform admins ever load it, so
// it stays out of the bundle every attendee and organizer downloads.
const AdminLayout = lazy(() => import('@/components/admin/AdminLayout'))
const AdminOverviewPage = lazy(() => import('@/pages/admin/AdminOverviewPage'))
const AdminAuditLogsPage = lazy(() => import('@/pages/admin/AdminAuditLogsPage'))
const AdminSettingsPage = lazy(() => import('@/pages/admin/AdminSettingsPage'))
const AdminComingNextPage = lazy(() => import('@/pages/admin/AdminComingNextPage'))
const AdminApprovalsPage = lazy(() => import('@/pages/admin/AdminApprovalsPage'))
const AdminUsersPage = lazy(() => import('@/pages/admin/AdminUsersPage'))
const AdminUserDetailPage = lazy(() => import('@/pages/admin/AdminUserDetailPage'))
const AdminOrganizationsPage = lazy(() => import('@/pages/admin/AdminOrganizationsPage'))
const AdminOrganizationDetailPage = lazy(() => import('@/pages/admin/AdminOrganizationDetailPage'))
const AdminEventsPage = lazy(() => import('@/pages/admin/AdminEventsPage'))
const AdminEventDetailPage = lazy(() => import('@/pages/admin/AdminEventDetailPage'))

function FullPageSpinner() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Spinner size="lg" />
    </div>
  )
}

// Signed out? Carry any query (e.g. ?invitation=) into the login screen so it
// survives the round trip and can be honored after sign-in.
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { session, loading, isRecovery } = useAuth()
  const location = useLocation()
  if (loading) return <FullPageSpinner />
  if (!session) {
    return <Navigate to={{ pathname: '/login', search: location.search }} replace />
  }
  // A recovery grant is a session, but it is not a sign-in: it came from opening
  // a link in an inbox, not from proving knowledge of the password. Keep it on
  // the reset screen until a new password is set or the user signs out.
  if (isRecovery) return <Navigate to="/reset-password" replace />
  return <>{children}</>
}

// The account type gate. Types are mutually exclusive, so a mismatch is not an
// error to report — it means the user is somewhere they do not belong, and the
// honest response is to put them where they do. This is a convenience, not a
// security boundary: every read and write behind it is authorized again by RLS
// against account_type and status.
function RequireAccount({
  allow,
  children,
}: {
  allow: (account: ReturnType<typeof useAuth>['account']) => boolean
  children: React.ReactNode
}) {
  const { account, loading } = useAuth()
  if (loading) return <FullPageSpinner />
  if (!allow(account)) return <Navigate to={accountHomePath(account)} replace />
  return <>{children}</>
}

// The attendee app additionally requires a usable professional profile, which
// is what the whole attendee experience is built around. Organizers are not
// sent through it: their onboarding is creating an organization.
function RequireCompleteProfile({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth()
  if (profile && !isProfileComplete(profile)) return <Navigate to="/onboarding" replace />
  return <>{children}</>
}

// An active organization membership — owner, admin or event manager — opens the
// organization area, whatever the person's primary account type is. An attendee
// on a team and an organizer account both pass; what each may do inside is
// decided by the backend, page by page, from the same membership.
function RequireOrganizationAccess({ children }: { children: React.ReactNode }) {
  const { memberships, loading, error, refresh } = useOrganizer()
  const { account } = useAuth()
  if (loading) return <FullPageSpinner />
  // Four states, not two: loading, could-not-ask, none, and some. Reporting the
  // middle one is what stops a dropped request from looking like a revoked
  // membership and redirecting the user out of the area they were working in.
  if (error && memberships.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <ErrorState message={error} onRetry={() => void refresh()} />
      </div>
    )
  }
  if (memberships.length === 0) {
    // An organizer account with no organization yet still owns this area: the
    // inner guard sends them to setup. Anyone else — an attendee whose
    // membership was revoked, say — has no organization home to show.
    if (account?.account_type === 'organizer' && account.status === 'active') {
      return <>{children}</>
    }
    return <Navigate to={accountHomePath(account)} replace />
  }
  return <>{children}</>
}

// An organizer with no organization has nothing to show, so the organizer area
// redirects to setup until they have one — except setup itself, which is where
// they either create one or accept an invitation to join one.
function RequireOrganization({ children }: { children: React.ReactNode }) {
  const { memberships, loading, error, refresh } = useOrganizer()
  const location = useLocation()
  if (loading) return <FullPageSpinner />
  if (error && memberships.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <ErrorState message={error} onRetry={() => void refresh()} />
      </div>
    )
  }
  if (memberships.length === 0 && location.pathname !== '/organizer/setup') {
    return <Navigate to="/organizer/setup" replace />
  }
  return <>{children}</>
}

// Where a signed-in user goes when they hit a route that is not theirs, or the
// catch-all. Reads the account rather than assuming the attendee dashboard.
function AccountHomeRedirect() {
  const { account, loading } = useAuth()
  if (loading) return <FullPageSpinner />
  return <Navigate to={accountHomePath(account)} replace />
}

// Entry for organization-invitation emails, which link here with
// `?invitation=<id>`. With that parameter the link is an invitation context,
// not an organizer-area page: it opens the existing invitation review/accept
// experience for whoever is signed in, regardless of account type — accepting
// is decided by the invitation RPCs, not the account type. Without the
// parameter this is the organizer's own invitations screen inside the organizer
// area, guarded exactly as before.
function OrganizerInvitationsEntry() {
  const [searchParams] = useSearchParams()
  if (searchParams.has('invitation')) return <OrganizationInvitationsPage />
  return (
    <RequireOrganizationAccess>
      <RequireOrganization>
        <OrganizerLayout />
      </RequireOrganization>
    </RequireOrganizationAccess>
  )
}

const DemoWorkspace = demoEntryEnabled ? lazy(() => import('@/preview/DemoWorkspace')) : null
const UnifiedSampleScope = unifiedOrganizerEnabled ? lazy(() => import('@/preview/departments/DepartmentScope')) : null
const UnifiedModule = unifiedOrganizerEnabled
  ? lazy(() => import('@/preview/UnifiedOrganizer').then((module) => ({ default: module.UnifiedModule }))) : null
const UnifiedDashboard = unifiedOrganizerEnabled
  ? lazy(() => import('@/preview/UnifiedOrganizer').then((module) => ({ default: module.UnifiedDashboard }))) : null
const UnifiedTeam = unifiedOrganizerEnabled
  ? lazy(() => import('@/preview/UnifiedOrganizer').then((module) => ({ default: module.UnifiedTeam }))) : null
const UnifiedEventDetail = unifiedOrganizerEnabled
  ? lazy(() => import('@/preview/UnifiedOrganizer').then((module) => ({ default: module.UnifiedEventDetail }))) : null
const LiveDepartmentsPage = liveDepartmentsEnabled ? lazy(() => import('@/pages/organizer/DepartmentsPage')) : null
const LiveTasksPage = liveTasksEnabled ? lazy(() => import('@/pages/organizer/LiveTasksPage')) : null
const LiveOperationsPage = liveOperationsEnabled ? lazy(() => import('@/pages/organizer/operations/OperationsOverviewPage')) : null
// B06 live Finance. Out of the bundle unless its flag is enabled.
const LiveFinancePage = liveFinanceEnabled ? lazy(() => import('@/pages/organizer/finance/LiveFinancePage')) : null
// B07 live Procurement. Out of the bundle unless its flag is enabled.
const LiveProcurementPage = liveProcurementEnabled ? lazy(() => import('@/pages/organizer/procurement/LiveProcurementPage')) : null

const DepartmentPreviewPage = departmentPreviewEnabled
  ? lazy(() => import('@/preview/departments/DepartmentPage'))
  : null

export default function App() {
  const { session, account, loading, isRecovery } = useAuth()

  // The one place that may replace the whole application with a spinner, and
  // only while BOOTING: `loading` is no longer set for background work, so a
  // token refresh or a return to the tab can no longer unmount the router and
  // every page under it. See the auth listener in AuthContext.

  if (loading) return <FullPageSpinner />

  // Signed-in users are bounced off the auth screens to wherever their account
  // type says they belong — not to /dashboard, which only attendees have.
  const signedIn = session && !isRecovery
  const home = accountHomePath(account)

  const routes = (
      <Routes>
      <Route path="/" element={signedIn ? <Navigate to={home} replace /> : <MarketingHomePage />} />
      {/* `session && !isRecovery` throughout: during recovery a session exists,
          and treating it as a normal sign-in is what sent "Back to sign in" to
          the dashboard instead of the login screen. */}
      <Route path="/login" element={signedIn ? <Navigate to={home} replace /> : <LoginPage />} />
      <Route path="/signup" element={signedIn ? <Navigate to={home} replace /> : <SignUpPage />} />
      <Route
        path="/forgot-password"
        element={signedIn ? <Navigate to={home} replace /> : <ForgotPasswordPage />}
      />
      {/* A recovery link signs the user in before they reach this page, so the
          form has to stay reachable while a session exists. */}
      <Route
        path="/reset-password"
        element={signedIn ? <Navigate to={home} replace /> : <ResetPasswordPage />}
      />
      {/* Where the email confirmation link lands. Must not be session-gated:
          verification signs the user in, and the page routes them onward. */}
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route path="/p/:id" element={<PublicProfilePage />} />
      {/* The email link is public, but the page reads terms only for a signed-in,
          active recipient; the invitation RPCs enforce confirmed email ownership. */}
      <Route path="/partner/invitations" element={<PartnerInvitationPage />} />

      {/* Pending approval, suspended, vendor, sponsor, or a missing account
          record. Any signed-in user may reach it; it redirects them onward if
          their account turns out to have a home. */}
      <Route
        path="/account"
        element={
          <ProtectedRoute>
            <AccountStatusPage />
          </ProtectedRoute>
        }
      />

      {/* Platform admin workspace. One guard covers every page beneath it; it is
          a convenience, and RLS authorizes every read again. */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute>
            <RequireAccount allow={isActivePlatformAdmin}>
              <Suspense fallback={<FullPageSpinner />}>
                <AdminLayout />
              </Suspense>
            </RequireAccount>
          </ProtectedRoute>
        }
      >
        <Route index element={<AdminOverviewPage />} />
        <Route path="approvals" element={<AdminApprovalsPage />} />
        <Route path="users" element={<AdminUsersPage />} />
        <Route path="users/:userId" element={<AdminUserDetailPage />} />
        <Route path="organizations" element={<AdminOrganizationsPage />} />
        <Route path="organizations/:organizationId" element={<AdminOrganizationDetailPage />} />
        <Route path="events" element={<AdminEventsPage />} />
        <Route path="events/:eventId" element={<AdminEventDetailPage />} />
        {/* Partnership records are organization-private; administrators see
            platform-wide aggregates only. Old links land on analytics. */}
        <Route path="partnerships" element={<Navigate to="/admin/analytics" replace />} />
        <Route path="analytics" element={<AdminComingNextPage page="analytics" />} />
        <Route path="audit-logs" element={<AdminAuditLogsPage />} />
        <Route path="settings" element={<AdminSettingsPage />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>

      {/* ------------------------------------------------------------------ */}
      {/* Organizer — entry by account type (organizer) OR by an active        */}
      {/* organization membership (e.g. an attendee on a team).                */}
      {/* ------------------------------------------------------------------ */}
      {DemoWorkspace && (
        <Route path={demoPath + '/*'} element={
          <ProtectedRoute>
            <RequireOrganizationAccess>
              <RequireOrganization>
                <Suspense fallback={<FullPageSpinner />}><DemoWorkspace /></Suspense>
              </RequireOrganization>
            </RequireOrganizationAccess>
          </ProtectedRoute>
        } />
      )}
      <Route
        path="/organizer/setup"
        element={
          <ProtectedRoute>
            <RequireAccount allow={isActiveOrganizer}>
              <OrganizationSetupPage />
            </RequireAccount>
          </ProtectedRoute>
        }
      />
      <Route
        element={
          <ProtectedRoute>
            <RequireOrganizationAccess>
              <RequireOrganization>
                <OrganizerLayout />
              </RequireOrganization>
            </RequireOrganizationAccess>
          </ProtectedRoute>
        }
      >
        <Route path="/organizer" element={UnifiedDashboard ? <Suspense fallback={<FullPageSpinner />}><UnifiedDashboard /></Suspense> : <OrganizerDashboardPage />} />
        <Route path="/organizer/events" element={<EventsListPage />} />
        {/* Ordered before :id so "new" is not read as an event id. */}
        <Route path="/organizer/events/new" element={<EventFormPage />} />
        <Route path="/organizer/events/:id" element={UnifiedEventDetail ? <Suspense fallback={<FullPageSpinner />}><UnifiedEventDetail /></Suspense> : <OrganizerEventDetailPage />} />
        <Route path="/organizer/events/:id/edit" element={<EventFormPage />} />
        {/* The partner workspace. Nested under the event because a partnership
            only exists in one event's context, and `:id` rather than `:eventId`
            because that is this area's existing parameter name. */}
        <Route
          path="/organizer/events/:id/partners/:partnershipId"
          element={<PartnerDetailPage />}
        />
        <Route path="/organizer/people" element={<PeoplePage />} />
        <Route path="/organizer/partners" element={<PartnersPage />} />
        <Route path="/organizer/partners/:partnerId" element={<OrganizationPartnerPage />} />
        <Route path="/organizer/team" element={UnifiedTeam ? <Suspense fallback={<Spinner />}><UnifiedTeam /></Suspense> : <TeamPage />} />
        {UnifiedTeam && <Route path="/organizer/team/sample/:personId?"
          element={<Suspense fallback={<Spinner />}><UnifiedTeam /></Suspense>} />}
        {UnifiedModule && ([
          [liveOperationsEnabled ? 'sample-operations' : 'operations', 'operations'], [liveTasksEnabled ? 'sample-tasks/:taskId?' : 'tasks/:taskId?', 'tasks'],
          [liveTasksEnabled ? 'sample-my-tasks/:personalTaskId?' : 'my-tasks/:personalTaskId?', 'mine'],
          [liveApprovalsEnabled ? 'sample-approvals/:submissionId?' : 'approvals/:submissionId?', 'approvals'], ['events/sample/:sampleEventId', 'eventScenario'],
          [liveFinanceEnabled ? 'sample-finance/:financeSection?' : 'finance/:financeSection?', 'finance'], [liveProcurementEnabled ? 'sample-procurement/:procurementSection?' : 'procurement/:procurementSection?', 'procurement'],
          ['logistics/:logisticsSection?', 'logistics'], ['analytics/:analyticsSection?', 'analytics'],
          [sampleDepartmentsPath.slice('/organizer/'.length) + '/:departmentId?', 'departments'],
        ] as const).map(([path, module]) => (
          <Route key={path} path={'/organizer/' + path}
            element={<Suspense fallback={<Spinner />}><UnifiedModule module={module} /></Suspense>} />
        ))}
        {DepartmentPreviewPage && !UnifiedModule && (
          <Route path={sampleDepartmentsPath + '/:departmentId?'}
            element={<Suspense fallback={<Spinner size="lg" />}><DepartmentPreviewPage /></Suspense>} />
        )}
        {LiveDepartmentsPage && <Route path={departmentsPath + '/:departmentId?'}
          element={<Suspense fallback={<Spinner size="lg" />}><LiveDepartmentsPage /></Suspense>} />}
        {LiveTasksPage && <>
          <Route path="/organizer/tasks/:taskId?"
            element={<Suspense fallback={<Spinner size="lg" />}><LiveTasksPage /></Suspense>} />
          <Route path="/organizer/my-tasks/:personalTaskId?"
            element={<Suspense fallback={<Spinner size="lg" />}><LiveTasksPage personal /></Suspense>} />
        </>}
        {liveApprovalsEnabled && LiveTasksPage && <Route path="/organizer/approvals/:submissionId?"
          element={<Suspense fallback={<Spinner size="lg" />}><LiveTasksPage approvals /></Suspense>} />}
        {LiveOperationsPage && <Route path={operationsPath}
          element={<Suspense fallback={<Spinner size="lg" />}><LiveOperationsPage /></Suspense>} />}
        {LiveFinancePage && <Route path={financePath + '/:financeSection?'}
          element={<Suspense fallback={<Spinner size="lg" />}><LiveFinancePage /></Suspense>} />}
        {LiveProcurementPage && <Route path={procurementPath + '/:procurementSection?'}
          element={<Suspense fallback={<Spinner size="lg" />}><LiveProcurementPage /></Suspense>} />}
        <Route path="/organizer/settings" element={<OrganizationSettingsPage />} />
      </Route>

      {/* Email invitation entry. Standalone from the organizer area: with
          ?invitation= it must reach the existing invitation experience for any
          signed-in user; without it, the entry re-applies the same guards and
          the index route renders the organizer's invitations screen inside the
          organizer layout. */}
      <Route
        path="/organizer/invitations"
        element={
          <ProtectedRoute>
            <OrganizerInvitationsEntry />
          </ProtectedRoute>
        }
      >
        <Route index element={<MyInvitationsPage />} />
      </Route>

      {/* ------------------------------------------------------------------ */}
      {/* Sponsor workspace. Access is determined by the Phase 6A sponsor RPC; */}
      {/* no account-type or organizer-membership gate is applied here.        */}
      {/* ------------------------------------------------------------------ */}
      <Route
        element={
          <ProtectedRoute>
            <SponsorLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/sponsor" element={<SponsorHomePage />} />
        <Route path="/sponsor/partnerships" element={<SponsorPartnershipsPage />} />
        <Route path="/sponsor/partnerships/:partnershipId" element={<Navigate to="/sponsor/partnerships" replace />} />
      </Route>

      {/* ------------------------------------------------------------------ */}
      {/* Attendee                                                            */}
      {/* ------------------------------------------------------------------ */}
      <Route
        path="/onboarding"
        element={
          <ProtectedRoute>
            <RequireAccount allow={isActiveAttendee}>
              <OnboardingPage />
            </RequireAccount>
          </ProtectedRoute>
        }
      />
      <Route
        element={
          <ProtectedRoute>
            <RequireAccount allow={isActiveAttendee}>
              <RequireCompleteProfile>
                <AppLayout />
              </RequireCompleteProfile>
            </RequireAccount>
          </ProtectedRoute>
        }
      >
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/scan" element={<ScanQRPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/connections" element={<ConnectionsPage />} />
        <Route path="/connections/:id" element={<ConnectionDetailPage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/events/:id" element={<EventDetailPage />} />
        <Route path="/follow-ups" element={<FollowUpsPage />} />
        <Route path="/opportunities" element={<OpportunitiesPage />} />
        <Route path="/opportunities/:id" element={<OpportunityDetailPage />} />
        <Route path="/messages" element={<MessagesInboxPage />} />
        <Route path="/messages/:conversationId" element={<ConversationPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/invitations/organizations" element={<OrganizationInvitationsPage />} />
      </Route>

      {/* Event Mode — a dedicated full-bleed shell for one event, its own nav
          and its own connect flow. It is a sibling of the main app layout so
          the global Rally header never wraps it; the event home hero is the
          top of the screen. Same attendee guards and profile gate. */}
      <Route
        element={
          <ProtectedRoute>
            <RequireAccount allow={isActiveAttendee}>
              <RequireCompleteProfile>
                <EventModeProvider>
                  <EventModeLayout />
                </EventModeProvider>
              </RequireCompleteProfile>
            </RequireAccount>
          </ProtectedRoute>
        }
      >
        <Route path="/events/:eventId/home" element={<EventHomePage />} />
        <Route path="/events/:eventId/network" element={<EventNetworkPage />} />
        {/* The same ConnectionDetailPage the main app uses, mounted here so a
            connection opens without leaving the event shell. */}
        <Route path="/events/:eventId/connections/:connectionId" element={<ConnectionDetailPage />} />
        <Route path="/events/:eventId/info" element={<EventComingSoonPage />} />
        <Route path="/events/:eventId/agenda" element={<EventProgramPage />} />
        <Route path="/events/:eventId/schedule" element={<EventProgramPage />} />
        <Route path="/events/:eventId/speakers" element={<EventSpeakersPage />} />
        <Route path="/events/:eventId/speakers/:speakerId" element={<SpeakerDetailPage />} />
        <Route path="/events/:eventId/exhibitors" element={<EventExhibitorsPage />} />
        <Route path="/events/:eventId/exhibitors/:exhibitorId" element={<ExhibitorDetailPage />} />
        <Route path="/events/:eventId/map" element={<EventComingSoonPage />} />
        <Route path="/events/:eventId/deal-room" element={<EventComingSoonPage />} />

        {/* Messaging inside Event Mode: the existing Rally messaging pages
            reuse with event-scoped URLs, so the Event Mode nav stays visible
            and Messages can highlight correctly. */}
        <Route path="/events/:eventId/messages" element={<MessagesInboxPage />} />
        <Route path="/events/:eventId/messages/:conversationId" element={<ConversationPage />} />
      </Route>

      <Route
        path="*"
        element={
          <ProtectedRoute>
            <AccountHomeRedirect />
          </ProtectedRoute>
        }
      />
      </Routes>
  )

  return <OrganizerProvider>
    {UnifiedSampleScope && signedIn ? <Suspense fallback={<FullPageSpinner />}>
      <UnifiedSampleScope operations unified>{routes}</UnifiedSampleScope>
    </Suspense> : routes}
  </OrganizerProvider>
}
