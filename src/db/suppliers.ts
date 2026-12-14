import { db, saveMany, uid, round2, type SyncTable } from './db'
import type { Base, MoneyTx, Product, Purchase, PurchaseLine, StockMove, Supplier, SupplierReturn, SupTx } from './types'
import { useSession } from '../store/session'
import { logActivity } from './activity'

type Item = { tbl: SyncTable; row: Base }
const me = () => useSession.getState().user?.id || ''
const now = () => Date.now()

function sup(supplierId: string, amount: number, kind: SupTx['kind'], extra: Partial<SupTx> = {}): Item {
  return { tbl: 'supTx', row: { id: 'st_' + uid(), supplierId, amount: round2(amount), kind, createdBy: me(), createdAt: now(), updatedAt: 0, ...extra } as SupTx }
}
function money(accountId: string, amount: number, extra: Partial<MoneyTx> = {}): Item {
  return { tbl: 'moneyTx', row: { id: 'mt_' + uid(), accountId, amount: round2(amount), kind: 'supplier', createdBy: me(), createdAt: now(), updatedAt: 0, ...extra } as MoneyTx }
}
function move(l: { variantId: string; productId: string }, locationId: string, qty: number, kind: StockMove['kind'], ref: string, note?: string): Item {
  return { tbl: 'stockMoves', row: { id: 'm_' + uid(), variantId: l.variantId, productId: l.productId, locationId, qty, kind, ref, note, createdBy: me(), createdAt: now(), updatedAt: 0 } as StockMove }
}

export interface PurchaseDraft {
  supplierId: string
  mode: 'purchase' | 'consign'
  invoiceNo?: string
  date: string
  locationId: string
  lines: { variantId: string; productId: string; qty: number; cost: number }[]
  discount: number
  shipping: number
  paid: number
  payAccountId?: string
  note?: string
}

// توزيع النقل والخصم على تكلفة القطع بنسبة قيمتها
export function purchaseTotals(lines: PurchaseDraft['lines'], discount: number, shipping: number) {
  const subtotal = round2(lines.reduce((s, l) => s + l.qty * l.cost, 0))
  const total = round2(subtotal - discount + shipping)
  const factor = subtotal > 0 ? total / subtotal : 1
  return { subtotal, total, factor }
}

export async function commitPurchase(d: PurchaseDraft): Promise<Purchase> {
  const { subtotal, total, factor } = purchaseTotals(d.lines, d.discount, d.shipping)
  const id = 'pu_' + uid()
  const lines: PurchaseLine[] = d.lines.filter((l) => l.qty > 0).map((l) => ({ ...l, unitCost: round2(l.cost * factor) }))
  const p: Purchase = {
    id, supplierId: d.supplierId, mode: d.mode, invoiceNo: d.invoiceNo, date: d.date, locationId: d.locationId, lines,
    subtotal, discount: d.discount, shipping: d.shipping, total, paid: d.mode === 'purchase' ? d.paid : 0,
    payAccountId: d.paid ? d.payAccountId : undefined, note: d.note, createdBy: me(), createdAt: now(), updatedAt: 0
  }
  const items: Item[] = [{ tbl: 'purchases', row: p }]
  for (const l of lines) items.push(move(l, d.locationId, l.qty, 'purchase', id))
  // تحديث تكلفة الصنف وتاجره ونوعه (ملك/تصريف)
  const prodIds = [...new Set(lines.map((l) => l.productId))]
  const prods = await db().products.bulkGet(prodIds)
  for (const pr of prods) {
    if (!pr) continue
    const pl = lines.filter((l) => l.productId === pr.id)
    const qty = pl.reduce((s, l) => s + l.qty, 0)
    const avg = round2(pl.reduce((s, l) => s + l.qty * l.unitCost, 0) / qty)
    items.push({ tbl: 'products', row: { ...pr, cost: avg, supplierId: d.supplierId, consign: d.mode === 'consign' } as Product })
  }
  if (d.mode === 'purchase') {
    items.push(sup(d.supplierId, total, 'purchase', { ref: id, note: d.invoiceNo ? 'فاتورة ' + d.invoiceNo : undefined }))
    if (d.paid > 0 && d.payAccountId) {
      items.push(sup(d.supplierId, -d.paid, 'payment', { ref: id, accountId: d.payAccountId, note: 'دفعة مع الفاتورة' }))
      items.push(money(d.payAccountId, -d.paid, { ref: id, note: 'دفعة لتاجر' }))
    }
  }
  await saveMany(items)
  const s = await db().suppliers.get(d.supplierId)
  const pcs = lines.reduce((a, l) => a + l.qty, 0)
  await logActivity('sup.' + d.mode, `${d.mode === 'purchase' ? 'فاتورة شراء' : 'استلام تصريف'} من ${s?.name}: ${pcs} قطعة بقيمة ${total} ₪${p.paid ? ` (مدفوع ${p.paid})` : ''}`, { ref: id })
  return p
}

export async function voidPurchase(p: Purchase, reason: string) {
  const items: Item[] = [{ tbl: 'purchases', row: { ...p, voided: true, note: [p.note, 'ملغاة: ' + reason].filter(Boolean).join(' · ') } as Purchase }]
  for (const l of p.lines) items.push(move(l, p.locationId, -l.qty, 'adjust', p.id, 'إلغاء فاتورة شراء'))
  if (p.mode === 'purchase') {
    items.push(sup(p.supplierId, -p.total, 'void', { ref: p.id }))
    if (p.paid && p.payAccountId) {
      items.push(sup(p.supplierId, p.paid, 'void', { ref: p.id, note: 'إلغاء الدفعة' }))
      items.push(money(p.payAccountId, p.paid, { ref: p.id, kind: 'void', note: 'إلغاء دفعة تاجر' }))
    }
  }
  await saveMany(items)
  await logActivity('sup.void', `إلغاء فاتورة شراء ${p.invoiceNo || ''} (${p.total} ₪): ${reason}`, { flag: true, ref: p.id })
}

export async function paySupplier(s: Supplier, accountId: string, amount: number, note?: string) {
  const ref = 'sp_' + uid()
  await saveMany([sup(s.id, -amount, 'payment', { ref, accountId, note }), money(accountId, -amount, { ref, note: 'دفعة لـ' + s.name + (note ? ' · ' + note : '') })])
  await logActivity('sup.pay', `دفعة ${amount} ₪ للتاجر ${s.name}`, { ref })
}

export async function supplierOpening(s: Supplier, amount: number, note?: string) {
  await saveMany([sup(s.id, amount, 'opening', { note })])
  await logActivity('sup.opening', `رصيد افتتاحي ${amount} ₪ للتاجر ${s.name}`)
}

// مرتجع للتاجر: يخرج من المخزون، وإذا بضاعة ملك ينقص حسابه
export async function returnToSupplier(s: Supplier, locationId: string, lines: SupplierReturn['lines'], note?: string) {
  const id = 'sr_' + uid()
  const prods = await db().products.bulkGet([...new Set(lines.map((l) => l.productId))])
  const consign = prods.every((p) => p?.consign)
  const total = round2(lines.filter((l) => !prods.find((p) => p?.id === l.productId)?.consign).reduce((a, l) => a + l.qty * l.cost, 0))
  const r: SupplierReturn = { id, supplierId: s.id, mode: consign ? 'consign' : 'purchase', locationId, lines, total, note, createdBy: me(), createdAt: now(), updatedAt: 0 }
  const items: Item[] = [{ tbl: 'supReturns', row: r }]
  for (const l of lines) items.push(move(l, locationId, -l.qty, 'supplier_return', id, 'مرتجع لـ' + s.name))
  if (total > 0) items.push(sup(s.id, -total, 'return', { ref: id, note }))
  await saveMany(items)
  await logActivity('sup.return', `مرتجع للتاجر ${s.name}: ${lines.reduce((a, l) => a + l.qty, 0)} قطعة${total ? ` بقيمة ${total} ₪` : ' (تصريف)'}`, { flag: true, ref: id })
}

// ===== إحصائيات التاجر =====
export interface SupplierStats {
  ledger: number // مجموع دفتره (شراء − دفعات − مرتجعات)
  consignOwed: number // قيمة المباع من بضاعة التصريف (بالتكلفة)
  balance: number // علينا له
  bought: number
  sold: number
  revenue: number
  cost: number
  profit: number
  inStock: number
  stockValue: number
  products: { p: Product; bought: number; sold: number; revenue: number; cost: number; stock: number }[]
}

export async function supplierStats(supplierId: string): Promise<SupplierStats> {
  const [txs, products, purchases, returns, sales, moves] = await Promise.all([
    db().supTx.where('supplierId').equals(supplierId).toArray(),
    db().products.where('supplierId').equals(supplierId).toArray(),
    db().purchases.where('supplierId').equals(supplierId).toArray(),
    db().supReturns.where('supplierId').equals(supplierId).toArray(),
    db().sales.toArray(),
    db().stockMoves.toArray()
  ])
  const ledger = round2(txs.filter((t) => !t.deleted).reduce((s, t) => s + t.amount, 0))
  const map = new Map<string, { p: Product; bought: number; sold: number; revenue: number; cost: number; stock: number }>()
  for (const p of products.filter((x) => !x.deleted)) map.set(p.id, { p, bought: 0, sold: 0, revenue: 0, cost: 0, stock: 0 })
  for (const pu of purchases) if (!pu.voided && !pu.deleted) for (const l of pu.lines) { const r = map.get(l.productId); if (r) r.bought += l.qty }
  for (const rt of returns) if (!rt.deleted) for (const l of rt.lines) { const r = map.get(l.productId); if (r) r.bought -= l.qty }
  let consignOwed = 0
  for (const s of sales) {
    if (s.voided || s.deleted) continue
    const disc = s.subtotal > 0 ? s.discount / s.subtotal : 0
    for (const l of s.lines) {
      const r = map.get(l.productId)
      if (!r) continue
      r.sold += l.qty
      r.revenue += l.qty * l.price * (1 - disc)
      r.cost += l.qty * l.cost
      if (r.p.consign) consignOwed += l.qty * l.cost
    }
  }
  for (const m of moves) { if (m.deleted) continue; const r = map.get(m.productId); if (r) r.stock += m.qty }
  const list = [...map.values()].map((r) => ({ ...r, revenue: round2(r.revenue), cost: round2(r.cost) }))
  const sum = (f: (r: (typeof list)[number]) => number) => round2(list.reduce((a, r) => a + f(r), 0))
  consignOwed = round2(consignOwed)
  return {
    ledger, consignOwed, balance: round2(ledger + consignOwed),
    bought: sum((r) => r.bought), sold: sum((r) => r.sold), revenue: sum((r) => r.revenue), cost: sum((r) => r.cost),
    profit: sum((r) => r.revenue - r.cost), inStock: sum((r) => r.stock), stockValue: sum((r) => r.stock * (r.p.cost || 0)),
    products: list.sort((a, b) => b.sold - a.sold)
  }
}

// أرصدة كل التجار (للقائمة)
export async function supplierBalances(): Promise<Map<string, number>> {
  const ids = (await db().suppliers.toArray()).filter((s) => !s.deleted).map((s) => s.id)
  const m = new Map<string, number>()
  for (const id of ids) m.set(id, (await supplierStats(id)).balance)
  return m
}
