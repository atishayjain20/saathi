import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { api, ApiError, type Tokens, type User } from '../api'
import { useAuth } from '../auth'
import { AlertIcon } from '../components'
import { DestinationPhoto } from '../destinations'
import { useGuestTrips } from '../guestTrips'
import { isValidIndianMobile } from '../validation'

const RESEND_AFTER_SECONDS = 30

// A suspended account is announced once, by the notice at the top of the page (see auth.tsx).
const isSuspended = (error: unknown) => error instanceof ApiError && error.code === 'ACCOUNT_SUSPENDED'

function requestOtpMessage(error: unknown) {
  if (isSuspended(error)) return ''
  if (error instanceof ApiError && error.status === 429) return 'Too many requests. Please wait a few minutes and try again.'
  if (error instanceof ApiError && error.status === 403) return "This number can't be used on Saathi."
  return 'We could not send the OTP. Check your connection and try again.'
}

function verifyOtpMessage(error: unknown) {
  if (isSuspended(error)) return ''
  if (error instanceof ApiError && error.status === 401) return 'That code is wrong or has expired. Check it or request a new one.'
  // The server's own wording for a missing consent ("Accept the terms to continue").
  if (error instanceof ApiError && error.status === 400 && error.messages.length > 0) return error.messages.join(' ')
  if (error instanceof ApiError && error.status === 429) return 'Too many attempts. Please wait a few minutes and try again.'
  // The account limit comes with its own text, which tells the user to contact support.
  if (error instanceof ApiError && error.code === 'ACCOUNT_LIMIT') return error.messages.join(' ')
  if (error instanceof ApiError && error.status === 403) return "This number can't be used on Saathi."
  return 'We could not check the code. Check your connection and try again.'
}

/** Where to go after logging in: the page the person was sent from, if it is a page of this app. */
function returnPath(state: unknown) {
  const from = (state as { from?: unknown } | null)?.from
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login') ? from : null
}

/** An error line: icon and words, so it does not rely on colour. */
const ErrorLine = ({ children }: { children: string }) => <p role="alert" className="error flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{children}</p>

export default function Login() {
  const { user, ready, notice, signIn, acknowledgeSessionEnd } = useAuth()
  const from = returnPath(useLocation().state)
  const savedTrips = useGuestTrips().length
  const [step, setStep] = useState<'phone' | 'code'>('phone')
  const [digits, setDigits] = useState('')
  const [code, setCode] = useState('')
  // A new user's first verify is answered 400 TERMS_REQUIRED (the code is not used up). Only then the checkbox appears.
  const [needsConsent, setNeedsConsent] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const [consentMissing, setConsentMissing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(acknowledgeSessionEnd, [acknowledgeSessionEnd]) // the notice is on screen now; guest pages open again

  useEffect(() => {
    if (step !== 'code') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [step])

  if (ready && user) return <Navigate to={from ?? '/home'} replace />

  const secondsLeft = Math.max(0, Math.ceil((resendAt - now) / 1000))
  const phone = `+91${digits}`

  async function sendOtp(event?: FormEvent) {
    event?.preventDefault()
    if (!isValidIndianMobile(digits)) {
      setError('Enter a 10-digit mobile number starting with 6, 7, 8 or 9.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await api('/auth/otp/request', { method: 'POST', body: { phone } })
      setCode('')
      setNeedsConsent(false)
      setAgreed(false)
      setNow(Date.now())
      setResendAt(Date.now() + RESEND_AFTER_SECONDS * 1000)
      setStep('code')
    } catch (e) {
      setError(requestOtpMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function verifyOtp(event: FormEvent) {
    event.preventDefault()
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code from your SMS.')
      return
    }
    if (needsConsent && !agreed) {
      setConsentMissing(true)
      setError('Please confirm you are 18 or older and agree to the Terms and Privacy Policy.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await api<Tokens & { user: User }>('/auth/otp/verify', { method: 'POST', body: { phone, code, ...(agreed && { acceptTerms: true }) } })
      signIn(result, result.user)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TERMS_REQUIRED') {
        setNeedsConsent(true)
        setError('Tick the box above to confirm you are 18 or older and agree to the Terms and Privacy Policy, then tap Verify and log in.')
      } else {
        setError(verifyOtpMessage(e))
      }
      setBusy(false)
    }
  }

  return (
    // A photo on top, then the form on a rounded panel that overlaps it. Centred and narrow on a wide screen.
    <div className="mx-auto max-w-sm">
      <DestinationPhoto city="Goa" eager className="-mx-5 h-52 md:mx-0 md:rounded-3xl" />
      <div className="relative -mx-5 -mt-8 rounded-t-3xl bg-canvas px-5 pt-6 md:mx-0 md:mt-4 md:px-0">
        {from && (
          <p role="status" className="mb-3 rounded-2xl bg-primary-soft p-3 text-sm font-medium">
            Log in to find travellers and chat.{savedTrips > 0 && ' Trips saved on this phone will be added to your account.'}
          </p>
        )}
        <h1 className="h1">Log in</h1>
        <p className="mt-1 text-muted">Use your mobile number. No password needed.</p>
        {notice && <ErrorLine>{notice}</ErrorLine>}
        {step === 'phone' ? (
          <form onSubmit={sendOtp} noValidate className="mt-4 space-y-4">
            <div>
              <label htmlFor="phone" className="label">Mobile number</label>
              <div className="flex gap-2">
                <span className="inline-flex min-h-13 items-center rounded-2xl border border-line-strong bg-surface-muted px-4 text-base font-semibold">+91</span>
                <input
                  id="phone"
                  className="field"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  value={digits}
                  onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  aria-describedby="phone-hint"
                  aria-invalid={error ? true : undefined}
                />
              </div>
              <p id="phone-hint" className="hint">We will send a one-time code (OTP) by SMS.</p>
            </div>
            {error && <ErrorLine>{error}</ErrorLine>}
            <button type="submit" className="btn w-full" disabled={busy}>Send OTP</button>
          </form>
        ) : (
          <form onSubmit={verifyOtp} noValidate className="mt-4 space-y-4">
            <p>
              We sent a code to <strong>+91 {digits}</strong>.{' '}
              <button type="button" className="min-h-11 font-medium text-link underline" onClick={() => { setStep('phone'); setError('') }}>
                Change number
              </button>
            </p>
            <div>
              <label htmlFor="code" className="label">6-digit code</label>
              <input
                id="code"
                className="field tracking-widest"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                aria-invalid={error ? true : undefined}
              />
            </div>
            {needsConsent && (
              <label className="flex min-h-11 items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 size-6 shrink-0 accent-primary"
                  checked={agreed}
                  onChange={(e) => (setAgreed(e.target.checked), setConsentMissing(false))}
                  aria-invalid={consentMissing ? true : undefined}
                />
                <span>
                  I am 18 or older and agree to the{' '}
                  <Link to="/terms" target="_blank" rel="noopener noreferrer" className="font-medium text-link underline">Terms</Link> and{' '}
                  <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-link underline">Privacy Policy</Link>
                </span>
              </label>
            )}
            {error && <ErrorLine>{error}</ErrorLine>}
            <button type="submit" className="btn w-full" disabled={busy}>Verify and log in</button>
            {secondsLeft > 0 ? (
              <p className="hint">You can resend in {secondsLeft} s</p>
            ) : (
              <button type="button" className="btn-secondary w-full" onClick={() => sendOtp()} disabled={busy}>
                Resend OTP
              </button>
            )}
          </form>
        )}
        <p className="hint mt-4">
          By continuing you agree to the{' '}
          <Link to="/terms" target="_blank" rel="noopener noreferrer" className="font-medium text-link underline">Terms</Link> and{' '}
          <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-link underline">Privacy Policy</Link>.
        </p>
      </div>
    </div>
  )
}
