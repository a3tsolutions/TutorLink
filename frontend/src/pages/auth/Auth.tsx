import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, GraduationCap, Info, Users } from 'lucide-react'
import { LogoMark } from '../../components/branding/Logo'
import { Button, ButtonLink } from '../../components/ui/Button'
import { TextField } from '../../components/ui/Field'
import { Dialog } from '../../components/ui/Dialog'
import type { Role } from '../../db/schema'
import { apiIsLive, httpApi, isApiError, userMessage } from '../../api'
import { homeFor, useAuth } from '../../auth/AuthProvider'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function Shell({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="container-page grid min-h-[calc(100svh-4rem)] place-items-center py-6 sm:py-8">
      <div className="card w-full max-w-md p-6 sm:p-8">
        <LogoMark size={44} />
        <h1 className="display mt-4 text-3xl">{title}</h1>
        <p className="mt-1 text-sm">{sub}</p>
        <div className="mt-6">{children}</div>
      </div>
    </div>
  )
}

function RolePicker({ role, setRole }: { role: Exclude<Role, 'admin'>; setRole: (r: Exclude<Role, 'admin'>) => void }) {
  const opts = [{ v: 'parent' as const, label: 'Parent or student', icon: Users }, { v: 'tutor' as const, label: 'Tutor', icon: GraduationCap }]
  return (
    <fieldset className="mb-5">
      <legend className="label">I am a</legend>
      <div className="grid grid-cols-2 gap-2">
        {opts.map((o) => (
          <label key={o.v} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-semibold has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-amber ${role === o.v ? 'border-forest bg-sage/60 text-forest-deep' : 'border-line bg-white'}`}>
            <input type="radio" name="role" className="sr-only" checked={role === o.v} onChange={() => setRole(o.v)} />
            <o.icon className="size-4 text-forest" aria-hidden />{o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function PasswordField({ value, onChange, error, label = 'Password', autoComplete }: { value: string; onChange: (v: string) => void; error?: string; label?: string; autoComplete: string }) {
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <TextField label={label} required type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} error={error} autoComplete={autoComplete} className="input pr-11" />
      <button type="button" onClick={() => setShow(!show)} className="absolute right-2 top-[30px] rounded-md p-2 text-forest hover:bg-sage/60" aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  )
}

/** Shown after a valid submit: honest that sign-in needs the backend, then offers the demo dashboard. */
function NotConnected({ role }: { role: Role }) {
  return (
    <div role="alert" className="rise rounded-xl border border-amber/50 bg-amber/10 p-4 text-sm">
      <p className="flex items-center gap-2 font-bold text-amber-ink"><Info className="size-4" /> Sign-in isn’t connected yet</p>
      <p className="mt-1">This demo has no account system, so we could not sign you in. Nothing you typed was stored.</p>
      <ButtonLink to={role === 'tutor' ? '/dashboard/tutor' : '/dashboard/parent'} size="sm" className="mt-3">Open the demo {role} dashboard</ButtonLink>
    </div>
  )
}

export function Login() {
  const { login, sessionExpired } = useAuth()
  const nav = useNavigate()
  const from = (useLocation().state as { from?: string } | null)?.from
  const [formError, setFormError] = useState('')
  const [role, setRole] = useState<'parent' | 'tutor'>('parent')
  const [email, setEmail] = useState(''), [pw, setPw] = useState('')
  const [err, setErr] = useState<{ email?: string; pw?: string }>({})
  const [busy, setBusy] = useState(false), [result, setResult] = useState(false), [forgot, setForgot] = useState(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const x = { email: EMAIL.test(email) ? undefined : 'Enter a valid email address.', pw: pw.length ? undefined : 'Enter your password.' }
    setErr(x); setResult(false)
    if (x.email || x.pw) return
    if (!apiIsLive) { setBusy(true); setTimeout(() => { setBusy(false); setResult(true); setPw('') }, 800); return }
    setBusy(true); setFormError('')
    login({ email: email.trim(), password: pw })
      .then((u) => nav(from ?? homeFor(u.role), { replace: true }))
      .catch((e: unknown) => {
        // On the login form a 401 means wrong credentials, not an ended session (which is what userMessage would say).
        setFormError(isApiError(e) && e.kind === 'unauthenticated' ? (e.serverMessage ?? 'Incorrect email or password.') : userMessage(e))
        setPw('')
      })
      .finally(() => setBusy(false))
  }
  return (
    <Shell title="Welcome back" sub="Log in to manage saved tutors and enquiries.">
      {sessionExpired && <p role="status" className="mb-4 rounded-lg border border-amber/50 bg-amber/10 px-3 py-2 text-sm font-semibold text-amber-ink">Your session has ended. Please log in again.</p>}
      {!apiIsLive && <RolePicker role={role} setRole={setRole} />}
      <form onSubmit={submit} noValidate className="space-y-4">
        <TextField label="Email" required type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={err.email} autoComplete="email" />
        <PasswordField value={pw} onChange={setPw} error={err.pw} autoComplete="current-password" />
        <div className="text-right"><button type="button" onClick={() => setForgot(true)} className="text-sm font-semibold text-forest underline">Forgot password?</button></div>
        <Button type="submit" className="w-full" loading={busy}>{busy ? 'Logging in…' : 'Log in'}</Button>
        {formError && <p role="alert" className="text-sm font-semibold text-danger">{formError}</p>}
        {result && <NotConnected role={role} />}
      </form>
      <p className="mt-6 text-center text-sm">New to TutorLink? <Link to="/register" className="font-bold text-forest underline">Create an account</Link></p>
      <ForgotPassword open={forgot} onClose={() => setForgot(false)} />
    </Shell>
  )
}

export function Register() {
  const { register } = useAuth()
  const [formError, setFormError] = useState('')
  const [role, setRole] = useState<'parent' | 'tutor'>('parent')
  const [v, setV] = useState({ name: '', email: '', pw: '', pw2: '' })
  const [err, setErr] = useState<Partial<Record<keyof typeof v, string>>>({})
  const [busy, setBusy] = useState(false), [result, setResult] = useState(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const x: typeof err = {}
    if (v.name.trim().length < 2) x.name = 'Enter your name.'
    if (!EMAIL.test(v.email)) x.email = 'Enter a valid email address.'
    if (v.pw.length < 8 || !/\d/.test(v.pw) || !/[a-zA-Z]/.test(v.pw)) x.pw = 'Use at least 8 characters with letters and a number.'
    if (v.pw2 !== v.pw) x.pw2 = 'Passwords do not match.'
    setErr(x); setResult(false)
    if (Object.keys(x).length) return
    if (!apiIsLive) { setBusy(true); setTimeout(() => { setBusy(false); setResult(true); setV({ ...v, pw: '', pw2: '' }) }, 800); return }
    setBusy(true); setFormError('')
    register({ full_name: v.name.trim(), email: v.email.trim(), password: v.pw, role })
      .then(() => { setResult(true); setV({ ...v, pw: '', pw2: '' }) })
      .catch((e: unknown) => setFormError(userMessage(e)))
      .finally(() => setBusy(false))
  }
  return (
    <Shell title="Create your account" sub="Free for parents and tutors during the pilot.">
      <RolePicker role={role} setRole={setRole} />
      <form onSubmit={submit} noValidate className="space-y-4">
        <TextField label="Full name" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={err.name} autoComplete="name" />
        <TextField label="Email" required type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} error={err.email} autoComplete="email" />
        <PasswordField value={v.pw} onChange={(pw) => setV({ ...v, pw })} error={err.pw} autoComplete="new-password" />
        <PasswordField label="Confirm password" value={v.pw2} onChange={(pw2) => setV({ ...v, pw2 })} error={err.pw2} autoComplete="new-password" />
        <Button type="submit" className="w-full" loading={busy}>Create account</Button>
        {formError && <p role="alert" className="text-sm font-semibold text-danger">{formError}</p>}
        {result && (apiIsLive ? <p role="status" className="rounded-lg border border-forest/30 bg-sage/40 p-3 text-sm">If this address can be registered, your account is ready. You can log in now. If verification email is configured, check your inbox.</p> : <NotConnected role={role} />)}
      </form>
      <p className="mt-6 text-center text-sm">Already have an account? <Link to="/login" className="font-bold text-forest underline">Log in</Link></p>
    </Shell>
  )
}

export function VerifyEmail() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
  const [message, setMessage] = useState('Checking your verification link…')
  useEffect(() => {
    if (!apiIsLive || !token) { setMessage('This verification link is missing or unavailable. You can still log in.'); return }
    httpApi.auth.verifyEmail(token).then((result) => setMessage(result.message)).catch((e: unknown) => setMessage(userMessage(e)))
  }, [token])
  return <Shell title="Email verification" sub="Your account remains available while verification is optional.">
    <p role="status" className="text-sm">{message}</p>
    <ButtonLink to="/login" className="mt-5">Continue to log in</ButtonLink>
  </Shell>
}

export function ResetPassword() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
  const [password, setPassword] = useState(''), [confirm, setConfirm] = useState('')
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!token) return setError('This reset link is missing or unavailable.')
    if (password !== confirm) return setError('Passwords do not match.')
    if (password.length < 8 || !/\d/.test(password) || !/[a-zA-Z]/.test(password)) return setError('Use at least 8 characters with letters and a number.')
    setError(''); setBusy(true)
    httpApi.auth.completePasswordReset(token, password).then((result) => { setMessage(result.message); setPassword(''); setConfirm('') })
      .catch((e: unknown) => setError(userMessage(e))).finally(() => setBusy(false))
  }
  return <Shell title="Choose a new password" sub="The reset link expires after 30 minutes and works once.">
    {message ? <p role="status" className="text-sm">{message} <Link to="/login" className="font-bold text-forest underline">Log in</Link></p> :
      <form onSubmit={submit} className="space-y-4">
        <PasswordField label="New password" value={password} onChange={setPassword} autoComplete="new-password" />
        <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
        <Button type="submit" loading={busy}>Update password</Button>
      </form>}
  </Shell>
}

function ForgotPassword({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [email, setEmail] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [sent, setSent] = useState(false)
  const close = () => { onClose(); setSent(false); setErr(''); setEmail('') }
  return (
    <Dialog open={open} onClose={close} title="Reset your password">
      {sent ? (
        <div role="status" className="space-y-3 text-sm">
          <p>If an account exists for <strong>{email}</strong>, a reset link has been sent.</p>
          <Button onClick={close}>Back to log in</Button>
        </div>
      ) : (
        <form noValidate className="space-y-4" onSubmit={(e) => {
          e.preventDefault()
          if (!EMAIL.test(email)) return setErr('Enter a valid email address.')
          setErr(''); setBusy(true)
          if (apiIsLive) httpApi.auth.requestPasswordReset(email.trim()).then(() => setSent(true)).catch((e: unknown) => setErr(userMessage(e))).finally(() => setBusy(false))
          else setTimeout(() => { setBusy(false); setSent(true) }, 700)
        }}>
          <p className="text-sm">Enter the email you registered with and we’ll send a reset link.</p>
          <TextField label="Email" required type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={err} autoComplete="email" />
          <Button type="submit" loading={busy}>Send reset link</Button>
        </form>
      )}
    </Dialog>
  )
}
