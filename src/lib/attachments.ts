import { apiUrl, getToken } from './account'

// Large attachments (over 1.5 MB) live in IndexedDB on this device instead of
// inside the task JSON, so local storage and cloud sync stay small.

export const INLINE_ATTACHMENT_LIMIT = 1_500_000

const DB_NAME = 'nudge-attachments'
const STORE = 'files'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This device cannot store large files.'))
      return
    }
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(new Error('Could not open file storage.'))
  })
}

export async function putAttachment(id: string, dataUrl: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(dataUrl, id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(new Error('Could not save that file on this device.'))
  })
  db.close()
}

export async function getAttachment(id: string): Promise<string | null> {
  try {
    const db = await openDb()
    const value = await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(id)
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null)
      req.onerror = () => reject(new Error('Could not read the file.'))
    })
    db.close()
    return value
  } catch {
    return null
  }
}

export async function deleteAttachment(id: string): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
    db.close()
  } catch {
    /* ignore */
  }
}

export type RemoteFile = { id: string; size: number }

/** Upload a file to the server so other devices and team members can open it. */
export async function uploadAttachment(file: File, spaceId?: string | null): Promise<RemoteFile> {
  const token = getToken()
  if (!token) throw new Error('Sign in to share files.')
  const query = spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : ''
  const res = await fetch(apiUrl(`/api/files${query}`), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'x-file-name': encodeURIComponent(file.name.slice(0, 120)),
      'x-file-type': file.type || 'application/octet-stream',
    },
    body: file,
  })
  const body = (await res.json().catch(() => ({}))) as { file?: { id?: string; size?: number }; error?: string }
  if (!res.ok || !body.file?.id) throw new Error(typeof body.error === 'string' ? body.error : 'Could not upload that file.')
  return { id: body.file.id, size: body.file.size ?? file.size }
}

/** Open a server file and return a temporary local URL to show or download it. */
export async function fetchAttachmentUrl(id: string): Promise<string | null> {
  const token = getToken()
  if (!token) return null
  try {
    const res = await fetch(apiUrl(`/api/files/${encodeURIComponent(id)}`), {
      headers: { authorization: `Bearer ${token}` },
    })
    if (!res.ok) return null
    const blob = await res.blob()
    return URL.createObjectURL(blob)
  } catch {
    return null
  }
}

export async function deleteRemoteAttachment(id: string): Promise<void> {
  const token = getToken()
  if (!token) return
  try {
    await fetch(apiUrl(`/api/files/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}` },
    })
  } catch {
    /* ignore */
  }
}

/** Import a public Google Drive file to the account or team space as a remote attachment. */
export async function importDriveAttachment(url: string, spaceId?: string | null): Promise<RemoteFile & { name: string; type: string }> {
  const token = getToken()
  if (!token) throw new Error('Sign in first.')
  const res = await fetch(apiUrl('/api/drive/import'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ url, spaceId: spaceId ?? undefined }),
  })
  const body = (await res.json().catch(() => ({}))) as { file?: RemoteFile & { name: string; type: string }; error?: string }
  if (!res.ok || !body.file?.id) throw new Error(typeof body.error === 'string' ? body.error : 'Could not import that Drive file.')
  return body.file
}
