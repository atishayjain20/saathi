import { api, ApiError, type Album } from './api'
import { ShareImage, nativeShareAvailable } from './native/shareImage'

export const COLLAGE_WIDTH = 1080
export const COLLAGE_HEIGHT = 1350
export const FOOTER_HEIGHT = 150
export const MAX_COLLAGE_PHOTOS = 6
const GAP = 8
const BACKGROUND = '#fbf7f1'
const INK = '#17211f'
const ICON_SIZE = 96

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** One photo fills the area above the footer. More are two rows (the second row holds the extra one): 2 = 1+1, 3 = 1+2, 4 = 2+2, 5 = 2+3, 6 = 3+3. */
export function collageCells(count: number): Rect[] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_COLLAGE_PHOTOS) throw new RangeError('A collage holds 1 to 6 photos')
  const perRow = count === 1 ? [1] : [Math.floor(count / 2), count - Math.floor(count / 2)]
  const areaHeight = COLLAGE_HEIGHT - FOOTER_HEIGHT
  const rowHeight = (areaHeight - GAP * (perRow.length - 1)) / perRow.length
  return perRow.flatMap((columns, row) => {
    const width = (COLLAGE_WIDTH - GAP * (columns - 1)) / columns
    return Array.from({ length: columns }, (_, column) => ({
      x: Math.round(column * (width + GAP)),
      y: Math.round(row * (rowHeight + GAP)),
      width: Math.round(width),
      height: Math.round(rowHeight),
    }))
  })
}

/** The centred part of a source image that fills `cell` with no stretching (CSS object-fit: cover). */
export function coverCrop(sourceWidth: number, sourceHeight: number, cell: Rect) {
  const scale = Math.max(cell.width / sourceWidth, cell.height / sourceHeight)
  const sw = cell.width / scale
  const sh = cell.height / scale
  return { sx: (sourceWidth - sw) / 2, sy: (sourceHeight - sh) / 2, sw, sh }
}

/** CORS fetch, then blob, then bitmap: the canvas stays exportable, and an earlier no-CORS copy in the cache cannot be reused. */
async function loadBitmap(url: string) {
  const response = await fetch(url, { mode: 'cors', cache: 'no-store' })
  if (!response.ok) throw new Error(`Download failed (${response.status})`)
  return createImageBitmap(await response.blob())
}

/**
 * Draws the chosen album photos (in the order given) as a 1080x1350 JPEG with a Saathi footer. `albumPath` is the album's
 * API path. The list is fetched again first, because the links in the screen's copy expire after about 10 minutes.
 */
export async function makeCollage(albumPath: string, photoIds: string[]): Promise<Blob> {
  const cells = collageCells(photoIds.length)
  const { photos } = await api<Album>(albumPath)
  const urls = photoIds.map((id) => photos.find((photo) => photo.id === id)?.url)
  if (urls.some((url) => !url)) throw new ApiError(0, ['Some of those photos are no longer in the album. Choose again.'])

  let bitmaps: ImageBitmap[]
  try {
    bitmaps = await Promise.all(urls.map((url) => loadBitmap(url!)))
  } catch {
    throw new ApiError(0, ['Could not load the photos. Check your connection and try again.'])
  }
  const icon = await loadBitmap(`${import.meta.env.BASE_URL}icon-192.png`).catch(() => null) // the footer still has the name

  const canvas = document.createElement('canvas')
  canvas.width = COLLAGE_WIDTH
  canvas.height = COLLAGE_HEIGHT
  const context = canvas.getContext('2d')!
  context.fillStyle = BACKGROUND
  context.fillRect(0, 0, COLLAGE_WIDTH, COLLAGE_HEIGHT)
  bitmaps.forEach((bitmap, i) => {
    const cell = cells[i]
    const { sx, sy, sw, sh } = coverCrop(bitmap.width, bitmap.height, cell)
    context.drawImage(bitmap, sx, sy, sw, sh, cell.x, cell.y, cell.width, cell.height)
    bitmap.close()
  })

  context.font = 'bold 56px system-ui, sans-serif'
  context.textBaseline = 'middle'
  const nameWidth = context.measureText('Saathi').width
  const footerTop = COLLAGE_HEIGHT - FOOTER_HEIGHT
  const gap = icon ? 24 : 0
  const left = (COLLAGE_WIDTH - nameWidth - (icon ? ICON_SIZE + gap : 0)) / 2
  const middle = footerTop + FOOTER_HEIGHT / 2
  if (icon) {
    context.drawImage(icon, left, middle - ICON_SIZE / 2, ICON_SIZE, ICON_SIZE)
    icon.close()
  }
  context.fillStyle = INK
  context.fillText('Saathi', left + (icon ? ICON_SIZE + gap : 0), middle)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
  if (!blob) throw new ApiError(0, ['Could not make the collage. Try again.'])
  return blob
}

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/**
 * Hands the picture to the phone: the Android share sheet in the app, the Web Share sheet where the browser can share files,
 * otherwise a download. "cancelled" means the person closed the share sheet.
 */
export async function shareOrSave(blob: Blob, fileName: string): Promise<'shared' | 'saved' | 'cancelled'> {
  if (nativeShareAvailable()) {
    await ShareImage.share({ data: await toBase64(blob), title: 'Saathi trip collage' })
    return 'shared'
  }
  const file = new File([blob], fileName, { type: blob.type })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
      // Any other failure falls through to a download, so the picture is not lost.
    }
  }
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000) // revoking at once can cancel the download in Safari
  return 'saved'
}
