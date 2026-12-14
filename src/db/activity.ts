import { save, uid } from './db'
import { useSession } from '../store/session'

// سجل النشاط: كل حركة باسم من نفّذها، يشوفه المدير
export async function logActivity(action: string, text: string, opts: { flag?: boolean; ref?: string } = {}) {
  const u = useSession.getState().user
  if (!u) return
  const now = Date.now()
  await save('activity', {
    id: 'a_' + uid(), userId: u.id, userName: u.name, action, text,
    flag: opts.flag || undefined, ref: opts.ref, createdAt: now, updatedAt: now
  })
}
