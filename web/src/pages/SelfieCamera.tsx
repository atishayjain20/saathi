import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessages } from '../api'
import { AlertIcon } from '../components'

const MAX_EDGE = 1280 // plenty to see a face and a hand; keeps the JPEG far below the upload limit
const CAMERA_STOPPED = 'The camera stopped. Tap Start camera to take your selfie again.'
const NO_CAMERA = 'No camera was found on this device. You need a camera to verify your ID.'

type Phase = 'idle' | 'starting' | 'live' | 'captured'

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop())
}

function cameraProblem(error: unknown) {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Allow camera access to take your selfie. In the Android app: Settings > Apps > Saathi > Permissions > Camera.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return NO_CAMERA
  return 'Saathi could not start the camera. Close other apps that use it and try again.'
}

/**
 * A live selfie with the front camera. There is deliberately no file input: a gallery photo would not prove the person is there now.
 * The server picks the pose, so the pose is asked again on every retake. `onChange` gets the JPEG, or null when it is discarded.
 */
export default function SelfieCamera({ onChange, error, disabled }: { onChange: (photo: File | null) => void; error?: string; disabled?: boolean }) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [ready, setReady] = useState(false)
  const [pose, setPose] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const [photo, setPhoto] = useState<File | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const alive = useRef(true)

  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  // Switch the camera off when the page is left, so the camera light does not stay on.
  useEffect(() => {
    alive.current = true
    const stream = streamRef
    return () => {
      alive.current = false
      stopTracks(stream.current)
    }
  }, [])

  useEffect(() => {
    if (phase === 'live' && videoRef.current) videoRef.current.srcObject = streamRef.current
  }, [phase])

  // The button that was pressed disappears, so move focus to the next step.
  useEffect(() => {
    if ((phase === 'live' && ready) || phase === 'captured') document.getElementById('selfie-action')?.focus()
  }, [phase, ready])

  async function start() {
    setProblems([])
    if (!navigator.mediaDevices?.getUserMedia) {
      setProblems([window.isSecureContext === false ? 'The camera needs a secure connection (https). Open Saathi at its https address.' : NO_CAMERA])
      return
    }
    setPhase('starting')
    try {
      const { text } = await api<{ pose: string; text: string }>('/me/id-verification/selfie-pose', { method: 'POST' })
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: MAX_EDGE } }, audio: false })
      if (!alive.current) {
        stopTracks(stream)
        return
      }
      streamRef.current = stream
      // The camera can end by itself (app in the background, webcam unplugged); the preview would freeze with Take photo still on.
      stream.getTracks().forEach((track) => track.addEventListener('ended', () => {
        if (!alive.current || streamRef.current !== stream) return
        stopTracks(stream)
        streamRef.current = null
        setProblems([CAMERA_STOPPED])
        setPhase('idle')
      }))
      setPose(text)
      setReady(false)
      setPhase('live')
    } catch (e) {
      setProblems(e instanceof DOMException ? [cameraProblem(e)] : errorMessages(e))
      setPhase('idle')
    }
  }

  async function capture() {
    const video = videoRef.current!
    const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height) // the file is not mirrored, unlike the preview
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    if (!blob) {
      setProblems(['Could not take the photo. Try again.'])
      return
    }
    stopTracks(streamRef.current)
    streamRef.current = null
    const file = new File([blob], 'selfie.jpg', { type: 'image/jpeg' })
    setPhoto(file)
    setPhase('captured')
    onChange(file)
  }

  function retake() {
    setPhoto(null)
    onChange(null)
    void start()
  }

  const messages = [...problems, ...(error && phase !== 'captured' ? [error] : [])]

  return (
    <section aria-labelledby="selfie-heading">
      <h2 id="selfie-heading" className="label">Live selfie</h2>
      {phase === 'idle' && (
        <p className="hint">
          Take a live photo of you doing a pose we choose, with your front camera. Only our admins see it, through links that expire.
          We keep it while your account is active. An admin uses it to check you are the person on your ID and profile; no software matches faces.
          It is deleted when you delete your account. <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-link underline">Privacy Policy</Link>
        </p>
      )}

      {(phase === 'live' || phase === 'captured') && (
        <div className="mt-2">
          <p className="text-sm text-muted">Your pose</p>
          <p className="text-xl font-bold">{pose}</p>
        </div>
      )}
      {phase === 'live' && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          onLoadedMetadata={() => setReady(true)}
          className="mt-3 max-h-[70vh] w-full -scale-x-100 rounded-2xl bg-black"
        />
      )}
      {phase === 'captured' && preview && <img src={preview} alt="Your selfie" className="mt-3 max-h-[70vh] w-full rounded-2xl bg-black object-contain" />}

      {messages.length > 0 && (
        <div role="alert" className="error">
          {messages.map((message) => <p key={message} className="flex items-start gap-2"><AlertIcon className="mt-0.5 size-5" />{message}</p>)}
        </div>
      )}

      <div className="mt-3">
        {(phase === 'idle' || phase === 'starting') && (
          <button id="selfie-action" type="button" className="btn-secondary w-full" disabled={phase === 'starting' || disabled} onClick={start}>
            {phase === 'starting' ? 'Starting camera…' : 'Start camera'}
          </button>
        )}
        {phase === 'live' && (
          <>
            <button id="selfie-action" type="button" className="btn w-full" disabled={!ready} onClick={capture}>Take photo</button>
            {!ready && <p className="hint" role="status">Waiting for the camera…</p>}
          </>
        )}
        {phase === 'captured' && (
          <button id="selfie-action" type="button" className="btn-secondary w-full" disabled={disabled} onClick={retake}>Retake</button>
        )}
      </div>
    </section>
  )
}
