import { authedFetch, RpcError } from './client'

/** Sends one picture (already shrunk) for the chat; its name then goes in chat:send. */
export async function uploadChatPhoto(blob: Blob): Promise<string> {
  const res = await authedFetch('/api/chat-photos', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob })
  if (res.status === 404) throw new Error('The tablet needs its update before it can get pictures')
  const body = (await res.json()) as { ok: true; data: { name: string } } | { ok: false; error: { code: string; message: string } }
  if (!body.ok) throw new RpcError(body.error.code, body.error.message)
  return body.data.name
}

/** Pictures need the pairing token, so they're fetched and shown as blob: URLs (revoke when done). */
export async function chatPhotoUrl(name: string, size: 'thumb' | 'full'): Promise<string> {
  const res = await authedFetch(`/api/chat-photos/${encodeURIComponent(name)}${size === 'thumb' ? '/thumb' : ''}`)
  if (!res.ok) throw new Error('Picture not available')
  return URL.createObjectURL(await res.blob())
}
