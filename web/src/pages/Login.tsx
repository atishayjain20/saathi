import { useEffect, useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { api, ApiError, type Tokens, type User } from '../api'
import { useAuth } from '../auth'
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
  if (error instanceof ApiError && error.status === 429) return 'Too many attempts. Please wait a few minutes and try again.'
  if (error instanceof ApiError && error.status === 403) return "This number can't be used on Saathi."
  return 'We could not check the code. Check your connection and try again.'
}

export default function Login() {
  const { user, ready, notice, signIn } = useAuth()
  const [step, setStep] = useState<'phone' | 'code'>('phone')
  const [digits, setDigits] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (step !== 'code') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [step])

  if (ready && user) return <Navigate to="/home" replace />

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
    setBusy(true)
    setError('')
    try {
      const result = await api<Tokens & { user: User }>('/auth/otp/verify', { method: 'POST', body: { phone, code } })
      signIn(result, result.user)
    } catch (e) {
      setError(verifyOtpMessage(e))
      setBusy(false)
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">Log in</h1>
      {notice && <p role="alert" className="error mt-2">{notice}</p>}
      {step === 'phone' ? (
        <form onSubmit={sendOtp} noValidate className="mt-4 space-y-4">
          <div>
            <label htmlFor="phone" className="label">Mobile number</label>
            <div className="flex gap-2">
              <span className="inline-flex min-h-11 items-center rounded-lg border border-stone-500 bg-stone-100 px-3 text-base">+91</span>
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
          {error && <p role="alert" className="error">{error}</p>}
          <button type="submit" className="btn w-full" disabled={busy}>Send OTP</button>
        </form>
      ) : (
        <form onSubmit={verifyOtp} noValidate className="mt-4 space-y-4">
          <p>
            We sent a code to <strong>+91 {digits}</strong>.{' '}
            <button type="button" className="min-h-11 font-medium text-teal-800 underline" onClick={() => { setStep('phone'); setError('') }}>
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
          {error && <p role="alert" className="error">{error}</p>}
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
    </div>
  )
}
