import { api, ApiError } from './api'

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 5 * 1024 * 1024
const MAX_LONG_EDGE = 1600 // large enough that the text on an ID card stays readable

export function validateImageFile(file: File) {
  if (!ALLOWED_TYPES.includes(file.type)) return 'Choose a JPEG, PNG or WebP image.'
  return null
}

async function compressToJpeg(file: File) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_LONG_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff' // PNG/WebP transparency would otherwise turn black in a JPEG
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) throw new ApiError(0, ['Could not read that image. Try another one.'])
  // The limit applies to what we upload: a large phone photo is fine once it has been shrunk.
  if (blob.size > MAX_BYTES) throw new ApiError(400, ['The image is still larger than 5 MB after compression. Choose a different one.'])
  return blob
}

/** Compresses the image, uploads it with the pre-signed URL from `urlPath`, and returns the storage key. */
export async function uploadImage(file: File, urlPath: string) {
  const blob = await compressToJpeg(file)
  const { uploadUrl, key } = await api<{ uploadUrl: string; key: string }>(urlPath, {
    method: 'POST',
    body: { contentType: blob.type, contentLength: blob.size },
  })
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    // Content-Length is set by the browser from the blob size, which must equal the size we declared above.
    headers: { 'Content-Type': blob.type },
    body: blob,
  }).catch(() => null)
  if (!response?.ok) throw new ApiError(0, ['The image could not be uploaded. Check your connection and try again.'])
  return key
}
