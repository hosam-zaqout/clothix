import Dexie, { type Table } from 'dexie'
import type { User, Location, Activity, SettingRow, Base, Category, Product, Variant, StockMove, Transfer, StockCount, Account, MoneyTx, Customer, CustTx, Sale, DayClose, Supplier, Purchase, SupplierReturn, SupTx, Attendance, WorkerTx, ExpenseCat, Expense } from './types'

// الجداول التي تُزامَن مع السحابة. أي جدول جديد بالمراحل القادمة يُضاف هنا وفي schema أدناه.
export const SYNC_TABLES = ['users', 'locations', 'activity', 'settings', 'categories', 'products', 'variants', 'stockMoves', 'transfers', 'stockCounts', 'accounts', 'moneyTx', 'customers', 'custTx', 'sales', 'dayCloses', 'suppliers', 'purchases', 'supReturns', 'supTx', 'attendance', 'workerTx', 'expenseCats', 'expenses'] as const
export type SyncTable = (typeof SYNC_TABLES)[number]

export class ClothixDB extends Dexie {
  users!: Table<User, string>
  locations!: Table<Location, string>
  activity!: Table<Activity, string>
  settings!: Table<SettingRow, string>
  categories!: Table<Category, string>
  products!: Table<Product, string>
  variants!: Table<Variant, string>
  stockMoves!: Table<StockMove, string>
  transfers!: Table<Transfer, string>
  stockCounts!: Table<StockCount, string>
  accounts!: Table<Account, string>
  moneyTx!: Table<MoneyTx, string>
  customers!: Table<Customer, string>
  custTx!: Table<CustTx, string>
  sales!: Table<Sale, string>
  dayCloses!: Table<DayClose, string>
  suppliers!: Table<Supplier, string>
  purchases!: Table<Purchase, string>
  supReturns!: Table<SupplierReturn, string>
  supTx!: Table<SupTx, string>
  attendance!: Table<Attendance, string>
  workerTx!: Table<WorkerTx, string>
  expenseCats!: Table<ExpenseCat, string>
  expenses!: Table<Expense, string>
  outbox!: Table<{ key: string; tbl: string; id: string }, string> // تغييرات بانتظار الرفع
  meta!: Table<{ key: string; value: any }, string>

  constructor(name: string) {
    super(name)
    this.version(1).stores({
      users: 'id, phone, role, updatedAt',
      locations: 'id, kind, updatedAt',
      activity: 'id, userId, action, createdAt, flag',
      settings: 'id',
      outbox: 'key',
      meta: 'key'
    })
    this.version(2).stores({
      categories: 'id, parentId',
      products: 'id, code, name, categoryId, supplierId, updatedAt',
      variants: 'id, productId, barcode',
      stockMoves: 'id, variantId, productId, locationId, kind, ref, createdAt',
      transfers: 'id, createdAt',
      stockCounts: 'id, locationId, createdAt'
    })
    this.version(3).stores({
      accounts: 'id, kind, userId',
      moneyTx: 'id, accountId, kind, ref, customerId, createdAt, createdBy',
      customers: 'id, name, phone',
      custTx: 'id, customerId, kind, ref, createdAt',
      sales: 'id, no, customerId, createdAt, createdBy, locationId',
      dayCloses: 'id, day, createdAt'
    })
    this.version(4).stores({
      suppliers: 'id, name',
      purchases: 'id, supplierId, date, createdAt',
      supReturns: 'id, supplierId, createdAt',
      supTx: 'id, supplierId, kind, ref, createdAt'
    })
    this.version(5).stores({
      attendance: 'id, day, userId',
      workerTx: 'id, userId, kind, createdAt',
      expenseCats: 'id',
      expenses: 'id, day, categoryId, createdAt'
    })
  }
}

// قاعدة منفصلة لكل محل على الجهاز
let _db: ClothixDB | null = null
let _dbStore = ''

export function openStoreDb(storeId: string): ClothixDB {
  if (_db && _dbStore === storeId) return _db
  _db?.close()
  _db = new ClothixDB('clothix_' + storeId)
  _dbStore = storeId
  return _db
}

export function db(): ClothixDB {
  if (!_db) throw new Error('لم يتم فتح قاعدة المحل')
  return _db
}

export function hasDb(): boolean {
  return !!_db
}

// ===== كتابة مع تسجيل للرفع =====
// كل تعديل يمرّ من هنا ليصل للسحابة تلقائياً
export async function save<T extends Base>(tbl: SyncTable, row: T): Promise<T> {
  const d = db()
  const now = Date.now()
  const r = { ...row, updatedAt: Math.max(now, (row.updatedAt || 0) + 1) }
  await d.transaction('rw', (d as any)[tbl], d.outbox, async () => {
    await (d as any)[tbl].put(r)
    await d.outbox.put({ key: tbl + ':' + r.id, tbl, id: r.id })
  })
  notifyChange()
  return r
}

// حفظ عدة سجلات (من جداول مختلفة) بمعاملة واحدة
export async function saveMany(items: { tbl: SyncTable; row: Base }[]): Promise<void> {
  if (!items.length) return
  const d = db()
  const now = Date.now()
  const tables = [...new Set(items.map((i) => i.tbl))].map((t) => (d as any)[t])
  await d.transaction('rw', [...tables, d.outbox], async () => {
    for (const { tbl, row } of items) {
      const r = { ...row, updatedAt: Math.max(now, (row.updatedAt || 0) + 1) }
      await (d as any)[tbl].put(r)
      await d.outbox.put({ key: tbl + ':' + r.id, tbl, id: r.id })
    }
  })
  notifyChange()
}

// حذف ناعم (يبقى السجل علامةً حتى ينتشر الحذف لكل الأجهزة)
export async function softDelete(tbl: SyncTable, id: string): Promise<void> {
  const row = await (db() as any)[tbl].get(id)
  if (!row) return
  await save(tbl, { ...row, deleted: true })
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const r = await db().settings.get(key)
  return r && !r.deleted ? (r.value as T) : fallback
}
export async function setSetting(key: string, value: any): Promise<void> {
  const cur = await db().settings.get(key)
  await save('settings', { id: key, value, createdAt: cur?.createdAt ?? Date.now(), updatedAt: cur?.updatedAt ?? 0 })
}

// تنبيه المزامنة بوجود تغيير (يُربط من محرك المزامنة)
let changeListener: (() => void) | null = null
export function onLocalChange(fn: () => void) {
  changeListener = fn
}
function notifyChange() {
  changeListener?.()
}

// ===== أدوات =====
export function uid(): string {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function todayId(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// توحيد رقم الجوال: أرقام فقط، مع تحويل الأرقام العربية
export function normPhone(p: string): string {
  const map: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' }
  return p.replace(/[٠-٩]/g, (c) => map[c]).replace(/\D/g, '')
}

export async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function hashPassword(password: string): Promise<string> {
  return sha256('clothix:v1:' + password)
}
