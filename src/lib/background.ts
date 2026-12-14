// The user's own background picture. It lives in IndexedDB, not in the task
// state: localStorage is far too small for a photo. Exports carry a copy.

const DB_NAME = 'tasky'
const STORE = 'media'
const KEY = 'background'

/** The biggest file the picker accepts before shrinking it. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024
/** Wide pictures keep this many pixels so they stay sharp on large screens. */
const MAX_WIDTH = 3200
/** The account server stores the picture too, so keep the data URL under this. */
const MAX_DATA_URL = 1_500_000
/** Try these JPEG qualities; the first one that fits the size limit wins. */
const QUALITIES = [0.92, 0.85, 0.78, 0.7]

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB is not available.'))
  })
}

async function read(key: string): Promise<unknown> {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

async function write(key: string, value: unknown): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

async function remove(key: string): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const request = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(key)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

export function isSafeImageDataUrl(value: unknown): value is string {
  return typeof value === 'string' && /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value)
}

/** The saved background as a data URL, or null. */
export async function loadBackground(): Promise<string | null> {
  try {
    const value = await read(KEY)
    return isSafeImageDataUrl(value) ? value : null
  } catch {
    return null
  }
}

export async function saveBackground(dataUrl: string): Promise<void> {
  try {
    await write(KEY, dataUrl)
  } catch {
    /* private mode or no IndexedDB: the picture lasts for this session */
  }
}

export async function clearBackground(): Promise<void> {
  try {
    await remove(KEY)
  } catch {
    /* nothing to delete */
  }
}

/**
 * A small copy of the background, for sharing or a future upload.
 * Returns the same URL when it is already small enough.
 */
export async function compactBackground(dataUrl: string, maxChars = 260_000): Promise<string> {
  if (dataUrl.length <= maxChars) return dataUrl
  const image = await loadDataUrl(dataUrl)
  let width = Math.min(image.width, 1400)
  for (let attempt = 0; attempt < 4; attempt++) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, width)
    canvas.height = Math.max(1, Math.round((image.height * width) / image.width))
    const context = canvas.getContext('2d')
    if (!context) return dataUrl
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.8, 0.7, 0.6, 0.5, 0.42]) {
      const next = canvas.toDataURL('image/jpeg', quality)
      if (next.length <= maxChars) return next
    }
    width = Math.round(width * 0.75)
  }
  return dataUrl
}

function loadDataUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Could not read that picture.'))
    image.src = url
  })
}

/**
 * Turn a picked file into a wide JPEG data URL. Throws a readable error when
 * the file is not a picture or is too big.
 */
export async function fileToBackground(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('That file is not a picture.')
  if (file.size > MAX_PHOTO_BYTES) throw new Error('That picture is larger than 10 MB.')

  const bitmap = await loadBitmap(file)
  const scale = Math.min(1, MAX_WIDTH / bitmap.width)
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not read that picture.')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, width, height)
  if ('close' in bitmap) bitmap.close()

  let dataUrl = canvas.toDataURL('image/jpeg', QUALITIES[0])
  for (const quality of QUALITIES.slice(1)) {
    if (dataUrl.length <= MAX_DATA_URL) break
    dataUrl = canvas.toDataURL('image/jpeg', quality)
  }
  return dataUrl
}

function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') return createImageBitmap(file)
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read that picture.'))
    }
    image.src = url
  })
}
