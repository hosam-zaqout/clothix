import { db, saveMany, uid, type SyncTable } from './db'
import type { Base, Category, MoveKind, Product, StockMove, Variant } from './types'
import { useSession } from '../store/session'
import { logActivity } from './activity'

export type Qty = Map<string, Map<string, number>> // variantId → (locationId → qty)

// حساب كل الكميات من دفتر الحركات
export async function loadStock(): Promise<Qty> {
  const map: Qty = new Map()
  await db().stockMoves.each((m) => {
    if (m.deleted) return
    let v = map.get(m.variantId)
    if (!v) map.set(m.variantId, (v = new Map()))
    v.set(m.locationId, (v.get(m.locationId) || 0) + m.qty)
  })
  return map
}

export function qtyOf(stock: Qty, variantId: string, locationId?: string): number {
  const v = stock.get(variantId)
  if (!v) return 0
  if (locationId) return v.get(locationId) || 0
  let t = 0
  for (const q of v.values()) t += q
  return t
}

export function productQty(stock: Qty, variants: Variant[], locationId?: string): number {
  return variants.reduce((s, v) => s + qtyOf(stock, v.id, locationId), 0)
}

// مسار التصنيف: "بنطلون ← كابوي"
export function categoryPath(cats: Category[], id: string | null | undefined): string {
  const parts: string[] = []
  let cur = cats.find((c) => c.id === id)
  let guard = 0
  while (cur && guard++ < 10) {
    parts.unshift(cur.name)
    cur = cats.find((c) => c.id === cur!.parentId)
  }
  return parts.join(' ← ')
}

// كل التصنيفات تحت تصنيف معيّن (له ولأبنائه)
export function categoryAndChildren(cats: Category[], id: string): Set<string> {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const c of cats) if (c.parentId && out.has(c.parentId) && !out.has(c.id)) { out.add(c.id); grew = true }
  }
  return out
}

export function variantLabel(v: Pick<Variant, 'size' | 'color'>): string {
  return [v.size, v.color].filter(Boolean).join(' / ') || 'بدون مقاس'
}

// البحث بالباركود أو الرمز: يرجع متغيّراً محدداً أو موديلاً
export async function findByCode(text: string): Promise<{ variant?: Variant; product?: Product } | null> {
  const t = text.trim()
  if (!t) return null
  const v = (await db().variants.where('barcode').equals(t).toArray()).find((x) => !x.deleted)
  if (v) return { variant: v, product: await db().products.get(v.productId) }
  const p = (await db().products.where('code').equals(t).toArray()).find((x) => !x.deleted)
    || (await db().products.filter((x) => !x.deleted && x.code.toLowerCase() === t.toLowerCase()).first())
  if (p) return { product: p }
  return null
}

export interface MoveLine {
  variantId: string
  productId: string
  qty: number
}

function moveRow(l: MoveLine, locationId: string, kind: MoveKind, ref: string | undefined, note: string | undefined): StockMove {
  const now = Date.now()
  return {
    id: 'm_' + uid(), variantId: l.variantId, productId: l.productId, locationId, qty: l.qty, kind, ref, note,
    createdBy: useSession.getState().user?.id || '', createdAt: now, updatedAt: now
  }
}

// إدخال/تصحيح كميات بموقع
export async function addMoves(lines: MoveLine[], locationId: string, kind: MoveKind, note?: string, ref?: string) {
  const items = lines.filter((l) => l.qty !== 0).map((l) => ({ tbl: 'stockMoves' as SyncTable, row: moveRow(l, locationId, kind, ref, note) as Base }))
  await saveMany(items)
}

// تحويل بين موقعين: سجل تحويل + حركتين لكل سطر
export async function doTransfer(fromId: string, toId: string, lines: MoveLine[], note?: string) {
  const now = Date.now()
  const id = 't_' + uid()
  const clean = lines.filter((l) => l.qty > 0)
  const items: { tbl: SyncTable; row: Base }[] = [
    { tbl: 'transfers', row: { id, fromId, toId, lines: clean, note, createdBy: useSession.getState().user?.id || '', createdAt: now, updatedAt: now } as Base }
  ]
  for (const l of clean) {
    items.push({ tbl: 'stockMoves', row: moveRow({ ...l, qty: -l.qty }, fromId, 'transfer', id, note) })
    items.push({ tbl: 'stockMoves', row: moveRow(l, toId, 'transfer', id, note) })
  }
  await saveMany(items)
  const locs = await db().locations.bulkGet([fromId, toId])
  const total = clean.reduce((s, l) => s + l.qty, 0)
  await logActivity('stock.transfer', `تحويل ${total} قطعة من ${locs[0]?.name} إلى ${locs[1]?.name}`, { ref: id })
  return id
}

// تطبيق جرد: الفرق بين المعدود والمتوقع يصير حركة "count"
export async function applyCount(locationId: string, lines: { variantId: string; productId: string; expected: number; counted: number }[], scope: 'all' | 'partial') {
  const now = Date.now()
  const id = 'c_' + uid()
  const items: { tbl: SyncTable; row: Base }[] = [
    { tbl: 'stockCounts', row: { id, locationId, lines, scope, createdBy: useSession.getState().user?.id || '', createdAt: now, updatedAt: now } as Base }
  ]
  let diff = 0
  for (const l of lines) {
    const d = l.counted - l.expected
    if (d !== 0) {
      diff += Math.abs(d)
      items.push({ tbl: 'stockMoves', row: moveRow({ variantId: l.variantId, productId: l.productId, qty: d }, locationId, 'count', id, 'فرق جرد') })
    }
  }
  await saveMany(items)
  const loc = await db().locations.get(locationId)
  await logActivity('stock.count', `جرد ${loc?.name}: ${lines.length} صنف، فروقات ${diff} قطعة`, { flag: diff > 0, ref: id })
}
