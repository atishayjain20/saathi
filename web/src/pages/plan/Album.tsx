import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, errorMessages, type Album } from '../../api'
import { ConfirmDialog, Dialog, ErrorList, LoadFailed, Loading, nameOrFallback } from '../../components'
import { formatDate, todayIST } from '../../dates'
import { MAX_COLLAGE_PHOTOS, makeCollage, shareOrSave } from '../../collage'
import { uploadImage, validateImageFile } from '../../image'
import { useSocketEvent } from '../../realtime'
import ReportDialog from '../../ReportDialog'

// One fast editor sends many events; reload once, a second after the last one.
const RELOAD_DELAY_MS = 1000
const COLLAGE_FILE = 'saathi-trip-collage.jpg'

type Photo = Album['photos'][number]

function CollagePreview({ albumPath, photoIds, onClose }: { albumPath: string; photoIds: string[]; onClose: () => void }) {
  const [blob, setBlob] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')

  useEffect(() => {
    let stale = false
    let url: string | undefined
    makeCollage(albumPath, photoIds).then(
      (made) => {
        if (stale) return
        url = URL.createObjectURL(made)
        setBlob(made)
        setPreviewUrl(url)
      },
      (error) => !stale && setErrors(errorMessages(error)),
    )
    return () => {
      stale = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [albumPath, photoIds, attempt])

  async function save() {
    setBusy(true)
    setErrors([])
    setDone('')
    try {
      const result = await shareOrSave(blob!, COLLAGE_FILE)
      setDone(result === 'saved' ? 'Saved to your downloads.' : result === 'shared' ? 'Ready to share.' : '')
    } catch (error) {
      setErrors(errorMessages(error))
    }
    setBusy(false)
  }

  return (
    <Dialog title="Your collage" onClose={onClose}>
      {previewUrl ? (
        <img src={previewUrl} alt="Collage preview" className="mx-auto max-h-[60dvh] w-auto max-w-full rounded-2xl bg-surface-muted" />
      ) : errors.length === 0 ? (
        <Loading rows={1} className="h-64" />
      ) : null}
      <ErrorList messages={errors} />
      {done && <p role="status" className="mt-2 text-sm font-medium">{done}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {blob ? (
          <button type="button" className="btn" disabled={busy} onClick={save}>Save or share</button>
        ) : errors.length > 0 ? (
          <button type="button" className="btn" onClick={() => (setErrors([]), setAttempt((n) => n + 1))}>Try again</button>
        ) : null}
        <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  )
}

/**
 * Trip photos of one match (`kind` "request", `id` the request) or one group (`kind` "group", `id` the trip). Anyone in the
 * chat adds up to `max` photos each, and can pick 1 to 6 to make a collage on their own phone. Every write is followed by
 * a reload, so the screen ends at the server's state.
 */
export function AlbumPanel({ kind, id }: { kind: 'request' | 'group'; id: string }) {
  const path = `${kind === 'group' ? '/groups' : '/requests'}/${id}/album`
  const [data, setData] = useState<Album | null>(null)
  const [loadError, setLoadError] = useState<string[]>([])
  const [gone, setGone] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [notice, setNotice] = useState<string[]>([])
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null)
  const [deleting, setDeleting] = useState<Photo | null>(null)
  const [reporting, setReporting] = useState<Photo | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [previewing, setPreviewing] = useState<string[] | null>(null)
  const latestLoad = useRef(0)
  const loaded = useRef(false)
  const reloadTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const headingElement = useRef<HTMLHeadingElement>(null)

  const load = useCallback(() => {
    const mine = ++latestLoad.current
    return api<Album>(path).then(
      (result) => {
        if (mine !== latestLoad.current) return // a newer load started: this answer is old
        loaded.current = true
        setData(result)
        setLoadError([])
        setGone(false)
      },
      (error) => {
        if (mine !== latestLoad.current) return
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) setGone(true)
        else if (!loaded.current) setLoadError(errorMessages(error)) // later failures are quiet: what is on screen stays
      },
    )
  }, [path])

  useEffect(() => {
    const loads = latestLoad // a counter, not a DOM node
    load()
    return () => {
      clearTimeout(reloadTimer.current)
      loads.current++ // a late answer belongs to a screen that is gone
    }
  }, [load, attempt])

  const reloadSoon = () => {
    clearTimeout(reloadTimer.current)
    reloadTimer.current = setTimeout(load, RELOAD_DELAY_MS)
  }
  useSocketEvent('album-updated', (event) => (kind === 'group' ? event.tripId : event.requestId) === id && reloadSoon())
  // A cancelled match, a group that ended, or a member who left changes what this person may do or see.
  useSocketEvent('request-updated', (event) => kind === 'request' && event.requestId === id && reloadSoon())
  useSocketEvent('group-updated', (event) => kind === 'group' && event.tripId === id && reloadSoon())
  useSocketEvent('reconnected', () => void load())

  async function addPhotos(files: File[]) {
    if (!data || files.length === 0) return
    setNotice([])
    const room = data.max - data.myCount
    const messages: string[] = []
    const valid = files.filter((file) => {
      const problem = validateImageFile(file)
      if (problem && !messages.includes(problem)) messages.push(problem)
      return !problem
    })
    const batch = valid.slice(0, room)
    if (valid.length > batch.length) messages.push(`Only ${room} more photo${room === 1 ? '' : 's'} fit${room === 1 ? 's' : ''} in your ${data.max}; the rest were skipped.`)
    setNotice(messages)
    let failed = false
    for (const [index, file] of batch.entries()) {
      setProgress({ current: index + 1, total: batch.length })
      try {
        const key = await uploadImage(file, `${path}/upload-url`)
        await api(`${path}/photos`, { method: 'POST', body: { key } })
      } catch (error) {
        setNotice((now) => [...now, ...errorMessages(error)])
        failed = true
        break
      }
    }
    setProgress(null)
    if (batch.length > 0 || failed) await load()
  }

  const toggle = (photoId: string) => setSelected((now) => (now.includes(photoId) ? now.filter((p) => p !== photoId) : now.length < MAX_COLLAGE_PHOTOS ? [...now, photoId] : now))
  const stopSelecting = () => (setSelecting(false), setSelected([]))

  if (gone) return <p role="alert" className="mt-4 rounded-2xl bg-surface-muted p-4 text-center font-medium">The album is no longer available.</p>
  if (loadError.length > 0 && !data) return <div className="py-3"><LoadFailed messages={loadError} onRetry={() => (setLoadError([]), setAttempt((n) => n + 1))} /></div>
  if (!data) return <div className="py-3"><Loading rows={3} className="h-10 w-3/4" /></div>

  const { photos, myCount, max } = data
  const uploading = progress !== null
  const full = myCount >= max
  const canAdd = data.canUpload && !full && !uploading

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3">
      <h2 ref={headingElement} tabIndex={-1} className="mb-1 text-lg font-bold">Trip album</h2>
      {!data.canUpload && data.opensOn > todayIST() && <p className="mb-3 rounded-2xl bg-surface-muted p-3 text-sm font-medium">Photos open on {formatDate(data.opensOn)}</p>}

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple tabIndex={-1} aria-hidden="true" className="sr-only" onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          event.target.value = '' // so choosing the same file again still counts as a change
          void addPhotos(files)
        }} />
        <button type="button" className="btn btn-sm" disabled={!canAdd} onClick={() => input.current?.click()}>Add photos</button>
        {!selecting && <button type="button" className="btn-secondary btn-sm" disabled={photos.length === 0} onClick={() => (setNotice([]), setSelecting(true))}>Make collage</button>}
        <p className="chip" aria-label={`You added ${myCount} of ${max} photos`}>{myCount}/{max}</p>
      </div>
      {uploading && <p role="status" className="mb-2 text-sm font-medium">Uploading {progress.current} of {progress.total}</p>}
      {full && <p className="hint mb-2">You have added {max} photos. Delete one to add more.</p>}
      <ErrorList messages={notice} />

      {selecting && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-primary-soft p-3">
          <p className="grow font-medium">{selected.length} of {MAX_COLLAGE_PHOTOS} selected</p>
          <button type="button" className="btn btn-sm" disabled={selected.length === 0} onClick={() => setPreviewing(selected)}>Preview collage</button>
          <button type="button" className="btn-secondary btn-sm" onClick={stopSelecting}>Cancel</button>
        </div>
      )}

      {photos.length === 0 ? (
        <p className="py-2 text-muted">No photos yet. Add the first one.</p>
      ) : (
        <ul aria-label="Photos" className="grid grid-cols-3 gap-1.5">
          {photos.map((photo, index) => {
            const label = `Photo ${index + 1}, ${photo.mine ? 'yours' : `by ${nameOrFallback(photo.uploaderName)}`}`
            const picture = <img src={photo.url} alt={selecting ? '' : label} loading="lazy" className="aspect-square w-full rounded-xl bg-surface-muted object-cover" />
            const chosen = selected.includes(photo.id)
            return (
              <li key={photo.id}>
                {selecting ? (
                  <button type="button" aria-label={label} aria-pressed={chosen} disabled={!chosen && selected.length >= MAX_COLLAGE_PHOTOS} className={`relative block min-h-11 w-full rounded-xl ring-offset-2 ring-offset-canvas disabled:opacity-40 ${chosen ? 'ring-4 ring-primary' : ''}`} onClick={() => toggle(photo.id)}>
                    {picture}
                    {chosen && <span aria-hidden="true" className="absolute top-1.5 right-1.5 inline-flex size-6 items-center justify-center rounded-full bg-primary text-sm font-bold text-on-primary">✓</span>}
                  </button>
                ) : (
                  <>
                    {picture}
                    {photo.mine ? (
                      <button type="button" className="btn-secondary btn-sm mt-1 w-full px-2" onClick={() => setDeleting(photo)}>Delete<span className="sr-only"> {label}</span></button>
                    ) : (
                      <button type="button" className="btn-secondary btn-sm mt-1 w-full px-2" onClick={() => setReporting(photo)}>Report<span className="sr-only"> {label}</span></button>
                    )}
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete this photo?"
          confirmLabel="Yes, delete photo"
          cancelLabel="No, keep it"
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await api(`${path}/photos/${deleting.id}`, { method: 'DELETE' })
            setDeleting(null)
            setSelected((now) => now.filter((p) => p !== deleting.id))
            await load()
            headingElement.current?.focus()
          }}
        >
          <p>It will be removed for everyone in this {kind === 'group' ? 'group' : 'match'}.</p>
        </ConfirmDialog>
      )}
      {reporting && <ReportDialog name={reporting.uploaderName} path={`${path}/photos/${reporting.id}/report`} onClose={() => setReporting(null)} />}
      {previewing && <CollagePreview albumPath={path} photoIds={previewing} onClose={() => setPreviewing(null)} />}
    </div>
  )
}
