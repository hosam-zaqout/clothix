import { db, saveMany, save, uid, round2, normPhone, type SyncTable } from './db'
import type { Account, Base, Customer, CustTx, MoneyTx, Sale, SaleLine, SalePayment, StockMove, User } from './types'
import { useSession } from '../store/session'
import { logActivity } from './activity'

type Item = { tbl: SyncTable; row: Base }
const me = () => useSession.getState().user?.id || ''
const now = () => Date.now()

// ===== الحسابات المالية =====
const DEFAULT_ACCOUNTS: Omit<Account, 'createdAt' | 'updatedAt'>[] = [
  { id: 'acc_cash', name: 'صندوق الكاش', kind: 'cash', active: true, sort: 1 },
  { id: 'acc_bop', name: 'بنك فلسطين', kind: 'bank', active: true, sort: 2 },
  { id: 'acc_palpay', name: 'بال باي', kind: 'wallet', active: true, sort: 3 },
  { id: 'acc_jawwal', name: 'جوال باي', kind: 'wallet', active: true, sort: 4 }
]

// إنشاء الحسابات الافتراضية مرة واحدة (معرّفات ثابتة فلا تتكرر بين الأجهزة)
export async function ensureAccounts(): Promise<void> {
  const have = new Set((await db().accounts.toArray()).map((a) => a.id))
  const missing = DEFAULT_ACCOUNTS.filter((a) => !have.has(a.id))
  if (missing.length) await saveMany(missing.map((a) => ({ tbl: 'accounts', row: { ...a, createdAt: now(), updatedAt: 0 } })))
}

// محفظة شخص (موظف/مدير): حساب واحد لكل مستخدم
export async function personAccount(u: User): Promise<string> {
  const id = 'acc_u_' + u.id
  const ex = await db().accounts.get(id)
  if (!ex || ex.deleted) await save('accounts', { id, name: 'محفظة ' + u.name, kind: 'person', userId: u.id, active: true, sort: 50, createdAt: now(), updatedAt: ex?.updatedAt || 0 } as Account)
  return id
}

export async function accountBalances(): Promise<Map<string, number>> {
  const m = new Map<string, number>()
  await db().moneyTx.each((t) => {
    if (!t.deleted) m.set(t.accountId, round2((m.get(t.accountId) || 0) + t.amount))
  })
  return m
}

export async function customerBalances(): Promise<Map<string, number>> {
  const m = new Map<string, number>()
  await db().custTx.each((t) => {
    if (!t.deleted) m.set(t.customerId, round2((m.get(t.customerId) || 0) + t.amount))
  })
  return m
}

export async function customerBalance(id: string): Promise<number> {
  const rows = await db().custTx.where('customerId').equals(id).toArray()
  return round2(rows.filter((r) => !r.deleted).reduce((s, r) => s + r.amount, 0))
}

// إيجاد زبون بالجوال أو إنشاؤه (للبيع بالدين لزبون غير مسجّل)
export async function findOrCreateCustomer(name: string, phoneRaw: string, items: Item[]): Promise<Customer> {
  const phone = normPhone(phoneRaw)
  if (phone) {
    const ex = (await db().customers.where('phone').equals(phone).toArray()).find((c) => !c.deleted)
    if (ex) return ex
  }
  const c: Customer = { id: 'c_' + uid(), name: name.trim(), phone, createdBy: me(), createdAt: now(), updatedAt: 0 }
  items.push({ tbl: 'customers', row: c })
  return c
}

function money(accountId: string, amount: number, kind: MoneyTx['kind'], extra: Partial<MoneyTx> = {}): Item {
  return { tbl: 'moneyTx', row: { id: 'mt_' + uid(), accountId, amount: round2(amount), kind, createdBy: me(), createdAt: now(), updatedAt: 0, ...extra } as MoneyTx }
}
function cust(customerId: string, amount: number, kind: CustTx['kind'], extra: Partial<CustTx> = {}): Item {
  return { tbl: 'custTx', row: { id: 'ct_' + uid(), customerId, amount: round2(amount), kind, createdBy: me(), createdAt: now(), updatedAt: 0, ...extra } as CustTx }
}

// رقم فاتورة قصير وفريد حتى بدون نت (تاريخ + 4 رموز)
function invoiceNo(): string {
  const d = new Date()
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  return ymd + '-' + Math.random().toString(36).slice(2, 6).toUpperCase()
}

export interface SaleDraft {
  locationId: string
  lines: SaleLine[]
  discount: number
  payments: SalePayment[]
  customer?: { id?: string; name: string; phone: string }
  note?: string
  returnOf?: string // فاتورة البيع الأصلية
  creditToBalance?: boolean // عند الصافي السالب: الفرق يصير رصيد للزبون بدل إرجاعه
}

export function totals(lines: SaleLine[], discount: number) {
  const subtotal = round2(lines.reduce((s, l) => s + l.qty * l.price, 0))
  const total = round2(subtotal - (subtotal > 0 ? discount : 0))
  return { subtotal, total }
}

// ===== حفظ عملية بيع / مرتجع / تبديل =====
export async function commitSale(d: SaleDraft): Promise<Sale> {
  const items: Item[] = []
  const { subtotal, total } = totals(d.lines, d.discount)
  const paid = round2(d.payments.reduce((s, p) => s + p.amount, 0))
  const debt = round2(total - paid) // الباقي: موجب = دين، سالب = رصيد للزبون
  const hasSold = d.lines.some((l) => l.qty > 0)
  const hasRet = d.lines.some((l) => l.qty < 0)
  const kind: Sale['kind'] = hasSold && hasRet ? 'exchange' : hasRet ? 'return' : 'sale'

  let customer: Customer | undefined
  if (d.customer?.id) customer = await db().customers.get(d.customer.id)
  else if (d.customer?.name && d.customer.phone) customer = await findOrCreateCustomer(d.customer.name, d.customer.phone, items)
  if (Math.abs(debt) > 0.001 && !customer) throw new Error(debt > 0 ? 'الباقي دين — أدخل اسم الزبون وجواله' : 'أدخل الزبون ليضاف الرصيد لحسابه، أو أرجع المبلغ')

  const flags: string[] = []
  for (const l of d.lines) {
    if (l.qty > 0 && l.minPrice && l.price < l.minPrice) flags.push(`${l.name} (${l.label}) بـ${l.price} تحت أقل سعر ${l.minPrice}`)
    else if (l.qty > 0 && l.price !== l.listPrice) flags.push(`${l.name} (${l.label}) بـ${l.price} بدل ${l.listPrice}`)
  }
  if (d.discount > 0) flags.push(`خصم ${d.discount} ₪`)

  const id = 's_' + uid()
  const sale: Sale = {
    id, no: invoiceNo(), kind, locationId: d.locationId, customerId: customer?.id, customerName: customer?.name,
    lines: d.lines, subtotal, discount: d.discount, total, payments: d.payments.filter((p) => p.amount), debt,
    returnOf: d.returnOf, note: d.note, flags: flags.length ? flags : undefined, createdBy: me(), createdAt: now(), updatedAt: 0
  }
  items.push({ tbl: 'sales', row: sale })

  // المخزون: البيع ينقص، المرتجع يرجع للموقع
  for (const l of d.lines) {
    items.push({
      tbl: 'stockMoves',
      row: { id: 'm_' + uid(), variantId: l.variantId, productId: l.productId, locationId: d.locationId, qty: -l.qty, kind: l.qty > 0 ? 'sale' : 'return', ref: id, createdBy: me(), createdAt: now(), updatedAt: 0 } as StockMove
    })
  }
  // المال
  for (const p of sale.payments) {
    items.push(money(p.accountId, p.amount, p.amount >= 0 ? 'sale' : 'refund', { ref: id, customerId: customer?.id, payerName: p.payerName, payerPhone: p.payerPhone }))
  }
  // حساب الزبون
  if (customer && Math.abs(debt) > 0.001) items.push(cust(customer.id, debt, debt > 0 ? 'sale_debt' : 'credit', { ref: id, note: 'فاتورة ' + sale.no }))

  await saveMany(items)
  const kindTxt = kind === 'sale' ? 'بيع' : kind === 'return' ? 'مرتجع' : 'تبديل'
  const pcs = d.lines.reduce((s, l) => s + Math.abs(l.qty), 0)
  await logActivity('sale.' + kind, `${kindTxt} فاتورة ${sale.no}: ${pcs} قطعة، الصافي ${total} ₪${debt > 0 ? `، دين ${debt} ₪ على ${customer?.name}` : debt < 0 ? `، رصيد ${-debt} ₪ لـ${customer?.name}` : ''}`, { flag: flags.length > 0 || kind !== 'sale', ref: id })
  if (flags.length) await logActivity('sale.price', `⚠️ أسعار بفاتورة ${sale.no}: ${flags.join(' · ')}`, { flag: true, ref: id })
  return sale
}

// إلغاء فاتورة بقيود عكسية (للمدير)
// المرتجعات (غير الملغاة) المسجلة على فاتورة
export async function returnsOf(saleId: string): Promise<Sale[]> {
  return db().sales.filter((s) => s.returnOf === saleId && !s.voided && !s.deleted).toArray()
}

// كم قطعة من كل سطر لسا ممكن ترجع (المباع − اللي رجع)
export async function returnable(sale: Sale): Promise<Map<string, number>> {
  const left = new Map<string, number>()
  for (const l of sale.lines) if (l.qty > 0) left.set(l.variantId, (left.get(l.variantId) || 0) + l.qty)
  for (const r of await returnsOf(sale.id)) for (const l of r.lines) if (l.qty < 0 && left.has(l.variantId)) left.set(l.variantId, left.get(l.variantId)! + l.qty)
  return left
}

export async function voidSale(sale: Sale, reason: string): Promise<void> {
  if (sale.voided) return
  // إلغاء فاتورة عليها مرتجع بيرجّع القطع والمال مرتين — لازم يلغى المرتجع أولاً
  if ((await returnsOf(sale.id)).length) throw new Error('على هالفاتورة مرتجع/تبديل — ألغِ المرتجع أولاً')
  const items: Item[] = [{ tbl: 'sales', row: { ...sale, voided: true, voidedBy: me(), voidedAt: now(), note: [sale.note, 'سبب الإلغاء: ' + reason].filter(Boolean).join(' · ') } as Sale }]
  for (const l of sale.lines) {
    items.push({ tbl: 'stockMoves', row: { id: 'm_' + uid(), variantId: l.variantId, productId: l.productId, locationId: sale.locationId, qty: l.qty, kind: 'adjust', ref: sale.id, note: 'إلغاء فاتورة ' + sale.no, createdBy: me(), createdAt: now(), updatedAt: 0 } as StockMove })
  }
  for (const p of sale.payments) items.push(money(p.accountId, -p.amount, 'void', { ref: sale.id, note: 'إلغاء فاتورة ' + sale.no }))
  if (sale.customerId && Math.abs(sale.debt) > 0.001) items.push(cust(sale.customerId, -sale.debt, 'void', { ref: sale.id, note: 'إلغاء فاتورة ' + sale.no }))
  await saveMany(items)
  await logActivity('sale.void', `إلغاء فاتورة ${sale.no} (${sale.total} ₪): ${reason}`, { flag: true, ref: sale.id })
}

// ===== الزبائن: سداد / دين / رصيد افتتاحي =====
export async function collectPayment(c: Customer, accountId: string, amount: number, note?: string, payer?: { name?: string; phone?: string }) {
  const ref = 'pay_' + uid()
  await saveMany([
    cust(c.id, -amount, 'payment', { ref, accountId, note }),
    money(accountId, amount, 'collect', { ref, customerId: c.id, note: 'سداد من ' + c.name, payerName: payer?.name, payerPhone: payer?.phone })
  ])
  await logActivity('cust.pay', `سداد ${amount} ₪ من ${c.name}`, { ref })
}

// دين نقدي/تحويل: المال يخرج من حساب ويصير ديناً على الزبون
export async function addCashDebt(c: Customer, accountId: string, amount: number, kind: 'debt_cash' | 'debt_transfer', note?: string) {
  const ref = 'debt_' + uid()
  await saveMany([
    cust(c.id, amount, kind, { ref, accountId, note }),
    money(accountId, -amount, 'debt_out', { ref, customerId: c.id, note: 'دين لـ' + c.name + (note ? ' · ' + note : '') })
  ])
  await logActivity('cust.debt', `دين ${kind === 'debt_cash' ? 'نقدي' : 'تحويل'} ${amount} ₪ لـ${c.name}`, { flag: true, ref })
}

// رصيد افتتاحي/تسوية بدون حركة مال
export async function adjustCustomer(c: Customer, amount: number, kind: 'opening' | 'adjust', note?: string) {
  await saveMany([cust(c.id, amount, kind, { note })])
  await logActivity('cust.' + kind, `${kind === 'opening' ? 'رصيد افتتاحي' : 'تسوية'} ${amount} ₪ لـ${c.name}`, { flag: kind === 'adjust' })
}

// ===== الصندوق =====
export async function moveMoney(fromId: string, toId: string, amount: number, note?: string) {
  const ref = 'tr_' + uid()
  await saveMany([money(fromId, -amount, 'transfer', { ref, note }), money(toId, amount, 'transfer', { ref, note })])
  const a = await db().accounts.bulkGet([fromId, toId])
  await logActivity('cash.transfer', `تحويل ${amount} ₪ من ${a[0]?.name} إلى ${a[1]?.name}`, { ref })
}

export async function depositWithdraw(accountId: string, amount: number, note: string) {
  await saveMany([money(accountId, amount, amount >= 0 ? 'deposit' : 'withdraw', { note })])
  const a = await db().accounts.get(accountId)
  await logActivity('cash.' + (amount >= 0 ? 'deposit' : 'withdraw'), `${amount >= 0 ? 'إيداع' : 'سحب'} ${Math.abs(amount)} ₪ ${amount >= 0 ? 'في' : 'من'} ${a?.name}: ${note}`, { flag: amount < 0 })
}

// إقفال اليوم: الفرق بين المتوقع والفعلي يصير حركة تسوية
export async function closeDay(day: string, lines: { accountId: string; expected: number; actual: number }[], note?: string) {
  const id = 'dc_' + uid()
  const items: Item[] = [{ tbl: 'dayCloses', row: { id, day, lines, note, createdBy: me(), createdAt: now(), updatedAt: 0 } as Base }]
  let diff = 0
  for (const l of lines) {
    const d = round2(l.actual - l.expected)
    if (Math.abs(d) > 0.001) {
      diff += d
      items.push(money(l.accountId, d, 'closing', { ref: id, note: 'فرق إقفال ' + day }))
    }
  }
  await saveMany(items)
  await logActivity('cash.close', `إقفال يوم ${day}${Math.abs(diff) > 0.001 ? ` — فرق ${round2(diff)} ₪` : ' — مطابق'}`, { flag: Math.abs(diff) > 0.001, ref: id })
}
