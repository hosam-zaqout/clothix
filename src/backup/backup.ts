import { db, saveMany, SYNC_TABLES, todayId, type SyncTable } from '../db/db'
import type { Base } from '../db/types'
import { useSession } from '../store/session'
import { logActivity } from '../db/activity'

// نسخة كاملة لكل جداول المحل (ملف JSON)
export async function buildBackupJson(): Promise<string> {
  const data: Record<string, any[]> = {}
  for (const t of SYNC_TABLES) data[t] = await (db() as any)[t].toArray()
  const s = useSession.getState().store
  return JSON.stringify({ app: 'clothix', version: 1, storeId: s?.id, storeName: s?.name, exportedAt: Date.now(), data })
}

export function backupFilename(): string {
  const s = useSession.getState().store
  return `clothix-${(s?.name || 'store').replace(/[^\p{L}\p{N}_-]+/gu, '_')}-${todayId()}.json`
}

export async function downloadBackup() {
  const blob = new Blob([await buildBackupJson()], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = backupFilename()
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  await logActivity('backup.download', 'تنزيل نسخة احتياطية')
}

// الاسترجاع: يكتب كل السجلات كتعديلات جديدة فتنرفع للسحابة وتغلب النسخ الحالية
export async function restoreBackup(json: string): Promise<number> {
  const p = JSON.parse(json)
  if (p.app !== 'clothix' || !p.data) throw new Error('ملف غير صالح')
  const s = useSession.getState().store
  if (p.storeId && s && p.storeId !== s.id) throw new Error(`النسخة لمحل آخر (${p.storeName || p.storeId})`)
  const items: { tbl: SyncTable; row: Base }[] = []
  for (const t of SYNC_TABLES) for (const row of p.data[t] || []) items.push({ tbl: t, row })
  for (let i = 0; i < items.length; i += 2000) await saveMany(items.slice(i, i + 2000))
  await logActivity('backup.restore', `استرجاع نسخة احتياطية (${items.length} سجل) من ${new Date(p.exportedAt).toLocaleString('ar')}`, { flag: true })
  return items.length
}
