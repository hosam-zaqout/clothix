import { create } from 'zustand'
import { db, hasDb, onLocalChange, SYNC_TABLES } from '../db/db'
import { cloudConfigured, rpc } from './cloud'
import type { StoreInfo } from '../db/types'

// حالة المزامنة للواجهة
interface SyncState {
  status: 'off' | 'idle' | 'syncing' | 'offline' | 'error'
  pending: number
  lastAt: number
  error: string
  set: (p: Partial<SyncState>) => void
}
export const useSync = create<SyncState>((set) => ({
  status: cloudConfigured ? 'idle' : 'off',
  pending: 0,
  lastAt: 0,
  error: '',
  set: (p) => set(p)
}))

let store: StoreInfo | null = null
let running = false
let again = false
let timer: number | undefined
let onStoreStatus: ((s: { name: string; active: boolean; expires_at: string | null }) => void) | null = null
let onPulled: (() => void) | null = null

export function startSync(s: StoreInfo, opts: { onStatus: typeof onStoreStatus; onPulled: () => void }) {
  store = s
  onStoreStatus = opts.onStatus
  onPulled = opts.onPulled
  onLocalChange(() => {
    refreshPending()
    schedule(1500)
  })
  refreshPending()
  if (s.local || !cloudConfigured) {
    useSync.getState().set({ status: 'off' })
    return
  }
  schedule(300)
  window.clearInterval((startSync as any)._iv)
  ;(startSync as any)._iv = window.setInterval(() => schedule(0), 60_000)
  window.addEventListener('online', () => schedule(0))
}

export function stopSync() {
  store = null
  window.clearInterval((startSync as any)._iv)
  window.clearTimeout(timer)
}

async function refreshPending() {
  if (!hasDb()) return
  useSync.getState().set({ pending: await db().outbox.count() })
}

function schedule(ms: number) {
  if (!store || store.local || !cloudConfigured) return
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void syncNow(), ms)
}

export async function syncNow(): Promise<void> {
  if (!store || store.local || !cloudConfigured) return
  if (running) {
    again = true
    return
  }
  if (!navigator.onLine) {
    useSync.getState().set({ status: 'offline' })
    return
  }
  running = true
  useSync.getState().set({ status: 'syncing', error: '' })
  try {
    const s = store
    // 1) حالة الاشتراك
    const st = await rpc('store_status', { p_store: s.id, p_key: s.key })
    onStoreStatus?.(st)
    const writable = st.active && (!st.expires_at || st.expires_at >= today())
    // 2) رفع
    if (writable) await push(s)
    // 3) سحب
    const pulled = await pull(s)
    if (pulled > 0) onPulled?.()
    useSync.getState().set({ status: 'idle', lastAt: Date.now() })
  } catch (e: any) {
    const msg = String(e?.message || e)
    useSync.getState().set({ status: msg.includes('اتصال') ? 'offline' : 'error', error: msg })
  } finally {
    running = false
    await refreshPending()
    if (again) {
      again = false
      schedule(500)
    }
  }
}

async function push(s: StoreInfo) {
  const d = db()
  while (true) {
    const items = await d.outbox.limit(300).toArray()
    if (!items.length) return
    const rows: any[] = []
    for (const it of items) {
      const row = await (d as any)[it.tbl]?.get(it.id)
      if (row) rows.push({ tbl: it.tbl, id: it.id, data: row, updated_at: row.updatedAt || 0 })
    }
    if (rows.length) await rpc('sync_push', { p_store: s.id, p_key: s.key, p_rows: rows })
    // نحذف من الطابور فقط ما لم يتغيّر أثناء الرفع
    await d.transaction('rw', [d.outbox, ...SYNC_TABLES.map((t) => (d as any)[t])], async () => {
      for (const it of items) {
        const row = await (d as any)[it.tbl]?.get(it.id)
        const sent = rows.find((r) => r.tbl === it.tbl && r.id === it.id)
        if (!row || !sent || row.updatedAt === sent.updated_at) await d.outbox.delete(it.key)
      }
    })
  }
}

async function pull(s: StoreInfo): Promise<number> {
  const d = db()
  // لو الجهاز كان على نسخة أقدم (جداول أقل)، تخطّى سجلات جداول ما كان يعرفها —
  // فلما تتغير قائمة الجداول نسحب كل شي من الأول مرة وحدة (الأحدث يفوز فما في تكرار)
  const sig = SYNC_TABLES.join(',')
  if ((await d.meta.get('pullTables'))?.value !== sig) {
    await d.meta.put({ key: 'pullSeq', value: 0 })
    await d.meta.put({ key: 'pullTables', value: sig })
  }
  let since: number = (await d.meta.get('pullSeq'))?.value || 0
  let applied = 0
  while (true) {
    const rows: any[] = await rpc('sync_pull', { p_store: s.id, p_key: s.key, p_since: since, p_limit: 1000 })
    if (!rows?.length) break
    await d.transaction('rw', [d.meta, d.outbox, ...SYNC_TABLES.map((t) => (d as any)[t])], async () => {
      for (const r of rows) {
        const t = (d as any)[r.tbl]
        if (!t) continue // جدول من نسخة أحدث للتطبيق
        const local = await t.get(r.id)
        const pending = await d.outbox.get(r.tbl + ':' + r.id)
        // الأحدث يفوز؛ والتعديل المحلي المعلّق الأحدث يبقى
        if (!local || (local.updatedAt || 0) < Number(r.updated_at) || (!pending && (local.updatedAt || 0) === Number(r.updated_at))) {
          await t.put(r.data)
          applied++
        }
      }
      since = Number(rows[rows.length - 1].seq)
      await d.meta.put({ key: 'pullSeq', value: since })
    })
    if (rows.length < 1000) break
  }
  return applied
}

function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
