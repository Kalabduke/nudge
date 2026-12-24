// Client helper for the Worker's AI proxy. The API key stays on the server.

import { apiUrl, getToken } from './account'

export type AiMode = 'summary' | 'subtasks' | 'rewrite'

export async function askAi(mode: AiMode, title: string, notes: string): Promise<string> {
  const token = getToken()
  if (!token) throw new Error('Sign in first to use AI.')
  let res: Response
  try {
    res = await fetch(apiUrl('/api/ai'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ mode, title, notes }),
    })
  } catch {
    throw new Error('Check your connection and try again.')
  }
  let data: { text?: unknown; error?: unknown } = {}
  try {
    data = (await res.json()) as typeof data
  } catch {
    /* not JSON */
  }
  if (!res.ok || typeof data.text !== 'string') {
    throw new Error(typeof data.error === 'string' && data.error ? data.error : 'The AI service did not answer.')
  }
  return data.text
}
