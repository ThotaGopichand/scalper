import { webClient } from '@/api/client'

export async function deskStore<T>(
  mode: string,
  op: 'apply' | 'profile' | 'read' | 'write',
  fields: Record<string, unknown> = {}
): Promise<T> {
  const response = await webClient.post<{ data: T }>(
    '/scalping/api/review',
    { op, mode, ...fields },
    { headers: { 'X-Scalper-Client': 'review-v1' }, timeout: 10000 }
  )
  return response.data.data
}
