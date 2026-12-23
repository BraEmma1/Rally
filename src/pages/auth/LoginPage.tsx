import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Users, Mail, Lock, Eye, EyeOff, X } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import { Input, Label } from '@/components/ui/Input'
import { GoogleButton } from '@/components/ui/GoogleButton'

export default function LoginPage() {
  const { signIn, signInWithGoogle, oauthError, clearOauthError } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  // An organization-invitation email links straight to the invitation
  // experience; when the recipient had to sign in first, the id survives here
  // and is honored after sign-in instead of dropping them on the dashboard.
  const invitationId = new URLSearchParams(location.search).get('invitation')
  // Carries the organizer choice back to sign-up. An invitation takes precedence.
  const signupLink = invitationId
    ? `/signup?invitation=${encodeURIComponent(invitationId)}`
    : new URLSearchParams(location.search).get('type') === 'organizer'
      ? '/signup?type=organizer'
      : '/signup'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [googleError, setGoogleError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setGoogleError(null)
    clearOauthError()
    setLoading(true)
    const { error: signInError } = await signIn(email, password)
    if (signInError) {
      setError(
        signInError.toLowerCase().includes('invalid login credentials')
          ? 'Incorrect email or password. Please try again.'
          : signInError
      )
      setLoading(false)
      return
    }
    if (invitationId) {
      navigate(`/organizer/invitations?invitation=${encodeURIComponent(invitationId)}`, { replace: true })
      return
    }
    navigate('/dashboard')
  }

  async function handleGoogle() {
    setGoogleError(null)
    setGoogleLoading(true)
    const { error: googleError } = await signInWithGoogle()
    if (googleError) {
      setGoogleError(googleError)
      setGoogleLoading(false)
    }
  }

  const socialError = googleError || oauthError
  const fieldClass = 'h-12 rounded-lg border-gray-300 pl-11 text-base'

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-2">
      <main className="flex flex-col px-6 py-8 sm:px-12 lg:px-16 lg:py-10 xl:px-24">
        <Link to="/" className="flex w-fit items-center gap-3 rounded-lg" aria-label="Rally home">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-600 text-white">
            <Users className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-display text-2xl font-bold tracking-[-0.01em] text-rally-navy">Rally</span>
        </Link>

        <div className="flex flex-1 items-center py-10">
          <div className="w-full max-w-[440px]">
            <h1 className="font-display text-3xl font-bold tracking-[-0.01em] text-rally-navy sm:text-[2.125rem]">
              Welcome back to Rally
            </h1>
            <p className="mt-2 text-base text-rally-muted">Sign in to manage your network.</p>

            <form onSubmit={handleSubmit} className="mt-8 space-y-5">
              <GoogleButton
                onClick={handleGoogle}
                loading={googleLoading}
                className="h-12 rounded-lg text-base font-semibold text-rally-navy"
              />

              {socialError && (
                <div
                  role="alert"
                  className="flex items-start justify-between gap-3 rounded-lg border border-error-200 bg-error-50 px-3 py-2.5 text-sm text-error-700"
                >
                  <span>{socialError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setGoogleError(null)
                      clearOauthError()
                    }}
                    className="mt-0.5 shrink-0 text-error-400 transition-colors hover:text-error-600"
                    aria-label="Dismiss error"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              <div className="flex items-center gap-4 text-sm text-gray-500">
                <span className="h-px flex-1 bg-gray-200" aria-hidden="true" />
                or sign in with email
                <span className="h-px flex-1 bg-gray-200" aria-hidden="true" />
              </div>

              <div>
                <Label htmlFor="email" className="font-semibold text-rally-navy">Email</Label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="jane@company.com"
                    required
                    className={fieldClass}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="password" className="font-semibold text-rally-navy">Password</Label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Your password"
                    required
                    className={`${fieldClass} pr-12`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-gray-500 hover:text-gray-700"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
                <div className="mt-3 flex justify-end">
                  <Link to="/forgot-password" className="text-sm font-semibold text-primary-600 hover:text-primary-700">
                    Forgot password?
                  </Link>
                </div>
              </div>

              {error && (
                <div role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-sm text-error-700">{error}</div>
              )}

              <Button type="submit" disabled={loading} className="h-12 w-full rounded-lg text-base font-semibold">
                {loading ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>

            <p className="mt-8 text-center text-sm text-rally-muted">
              New to Rally?{' '}
              <Link to={signupLink} className="font-semibold text-primary-600 hover:text-primary-700">
                Create an account
              </Link>
            </p>
          </div>
        </div>
      </main>

      <aside className="relative hidden overflow-hidden bg-[#01061a] lg:block" aria-hidden="true">
        <img
          src="/auth/sign-in-networking-1122.webp"
          srcSet="/auth/sign-in-networking-900.webp 900w, /auth/sign-in-networking-1122.webp 1122w"
          sizes="50vw"
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-bottom"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#01061a] via-[#01061a]/45 via-40% to-[#01061a]/80" />
        <div className="relative px-12 pt-20 xl:px-20 xl:pt-24">
          <p className="font-display text-5xl font-extrabold leading-[1.08] tracking-[-0.015em] text-white xl:text-6xl">
            Bring people
            <br />
            together.
          </p>
          <p className="mt-6 text-lg text-white/85">Your events. Your connections. One place.</p>
        </div>
      </aside>
    </div>
  )
}
