// محاكي تحميل للمحل التجريبي فقط — يعبّي بيانات وهمية ويشغّل آلاف العمليات
// ويقارن كل الأرصدة مع دفتر مستقل. يُحمَّل يدوياً من المتصفح بالتطوير (مش جزء من البرنامج).
import { db, save, saveMany, uid, round2, hashPassword, todayId } from '../src/db/db'
import type { Customer, Product, Sale, SaleLine, SalePayment, Supplier, User, Variant, Category, Purchase, Expense } from '../src/db/types'
import { useSession } from '../src/store/session'
import { loadStock } from '../src/db/inventory'
import { doTransfer, applyCount, addMoves } from '../src/db/inventory'
import { commitSale, voidSale, collectPayment, addCashDebt, adjustCustomer, moveMoney, depositWithdraw, closeDay, ensureAccounts, personAccount, accountBalances, customerBalances } from '../src/db/sales'
import { commitPurchase, voidPurchase, paySupplier, supplierOpening, returnToSupplier, supplierStats } from '../src/db/suppliers'
import { setAttendance, giveAdvance, payWorker, workerAdjust, walletToSalary, workerBalances, addExpense, deleteExpense, ensureExpenseCats } from '../src/db/workers'

// ===== عشوائي ثابت (نفس النتائج كل مرة) =====
let seed = 20261214
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))
const pick = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)]
const chance = (p: number) => rnd() < p

// ===== الحالة المعروضة للمتابعة =====
const S: any = ((window as any).__sim = { running: true, op: 0, target: 0, counts: {} as Record<string, number>, errors: [] as string[], mismatches: [] as string[], checkpoints: [] as string[], notes: [] as string[], started: 0, finished: 0 })
const count = (k: string) => (S.counts[k] = (S.counts[k] || 0) + 1)
const err = (m: string) => { S.errors.push(m); console.error('[sim]', m) }

// ===== الدفتر المستقل =====
const M = {
  stock: new Map<string, number>(), // variant|loc
  acc: new Map<string, number>(),
  cust: new Map<string, number>(),
  supLedger: new Map<string, number>(),
  worker: new Map<string, number>()
}
const add = (m: Map<string, number>, k: string, v: number) => m.set(k, round2((m.get(k) || 0) + v))
const sk = (v: string, l: string) => v + '|' + l

// ===== الوقت الافتراضي (نوزع العمليات على أيام ماضية) =====
const realNow = Date.now
let vt = 0
function useVirtualClock(start: number) { vt = start; Date.now = () => vt }
const tick = (min: number) => { vt += Math.round(min * 60000 * (0.5 + rnd())) }
const vday = () => todayId(new Date(vt))

// ===== بيانات وهمية =====
const CATS: [string, string[]][] = [
  ['بنطلونات', ['كابوي', 'قماش', 'سيليكون', 'جينز واسع']], ['قمصان', ['رسمي', 'كاجوال']], ['بلايز', ['قطن', 'صوف', 'بولو']],
  ['جاكيتات', ['جلد', 'جينز', 'شتوي']], ['أطقم', ['رياضي', 'بيجامات']], ['إكسسوارات', ['أحزمة', 'محافظ', 'طواقي']]
]
const COLORS = ['أسود', 'أبيض', 'كحلي', 'رمادي', 'أزرق', 'بيج', 'زيتي', 'خمري']
const NUM_SIZES = ['28', '30', '32', '34', '36', '38']
const TXT_SIZES = ['S', 'M', 'L', 'XL', 'XXL']
const FIRST = ['محمد', 'أحمد', 'محمود', 'خالد', 'يوسف', 'إبراهيم', 'عمر', 'علي', 'حسن', 'سامي', 'رامي', 'وسيم', 'نادر', 'فادي', 'طارق', 'باسل', 'مازن', 'زياد', 'أنس', 'معتز']
const LAST = ['أبو شعبان', 'الشوا', 'حلس', 'السقا', 'الريس', 'شحادة', 'عاشور', 'الخطيب', 'النجار', 'حمدان', 'سالم', 'زقوت', 'البنا', 'عودة', 'الطويل']
const phone = () => '059' + String(ri(1000000, 9999999))

async function seedData() {
  const st = useSession.getState()
  if (st.store?.id !== 's_test') throw new Error('المحاكي يشتغل على المحل التجريبي s_test فقط — المحل الحالي: ' + st.store?.id)
  await ensureAccounts()
  await ensureExpenseCats()
  const now = Date.now()

  // مواقع: محل + مخزنين على الأقل
  const locs = (await db().locations.toArray()).filter((l) => !l.deleted)
  if (locs.filter((l) => l.kind === 'warehouse').length < 2) {
    await save('locations', { id: 'loc_sim_w2', name: 'مخزن 2', kind: 'warehouse', active: true, sort: 3, createdAt: now, updatedAt: 0 } as any)
  }
  // تصنيفات
  const cats: Category[] = []
  for (const [top, subs] of CATS) {
    const t = { id: 'cat_' + uid(), name: top, parentId: null, createdAt: now, updatedAt: 0 } as unknown as Category
    cats.push(t)
    for (const s of subs) cats.push({ id: 'cat_' + uid(), name: s, parentId: t.id, createdAt: now, updatedAt: 0 } as unknown as Category)
  }
  await saveMany(cats.map((row) => ({ tbl: 'categories' as const, row })))
  // تجار: 4 شراء + 2 تصريف
  const sups: Supplier[] = ['معرض الأمل للملابس', 'شركة النخبة', 'مستودع الوادي', 'تاجر تركيا - أبو ماهر', 'تصريف - أبو رامي', 'تصريف - محلات الكرمل'].map((name) => ({ id: 'sup_' + uid(), name, phone: phone(), createdAt: now, updatedAt: 0 }))
  await saveMany(sups.map((row) => ({ tbl: 'suppliers' as const, row })))
  // أصناف: 60 موديل
  const leaf = cats.filter((c) => c.parentId)
  const items: { tbl: any; row: any }[] = []
  for (let i = 1; i <= 60; i++) {
    const cat = pick(leaf)
    const top = cats.find((c) => c.id === cat.parentId)!
    const numeric = top.name === 'بنطلونات'
    const sizes = (numeric ? NUM_SIZES : TXT_SIZES).slice(0, ri(3, 5))
    const colors = [...COLORS].sort(() => rnd() - 0.5).slice(0, ri(1, 3))
    const cost = ri(15, 120)
    const price = Math.round(cost * (1.4 + rnd() * 0.8) / 5) * 5
    const supIdx = i <= 12 ? 4 + (i % 2) : i % 4 // أول 12 موديل تصريف
    const p = { id: 'p_' + uid(), code: 'S-' + (100 + i), name: `${cat.name} ${top.name === 'إكسسوارات' ? '' : 'موديل '}${i}`.trim(), categoryId: cat.id, supplierId: sups[supIdx].id, consign: supIdx >= 4, cost, price, minPrice: Math.round(price * 0.85), lowStock: 3, active: true, createdAt: now, updatedAt: 0 } as Product
    items.push({ tbl: 'products', row: p })
    for (const size of sizes) for (const color of colors) {
      items.push({ tbl: 'variants', row: { id: 'v_' + uid(), productId: p.id, size, color, barcode: chance(0.8) ? '629' + String(ri(1e9, 9e9)) : undefined, createdAt: now, updatedAt: 0 } as Variant })
    }
  }
  await saveMany(items)
  // زبائن: 80
  const custs: Customer[] = []
  const used = new Set((await db().customers.toArray()).map((c) => c.phone))
  while (custs.length < 80) {
    const ph = phone()
    if (used.has(ph)) continue
    used.add(ph)
    custs.push({ id: 'c_' + uid(), name: pick(FIRST) + ' ' + pick(LAST), phone: ph, createdAt: now, updatedAt: 0 })
  }
  await saveMany(custs.map((row) => ({ tbl: 'customers' as const, row })))
  // موظفين: 3 إضافيين بيوميات
  const ph = await hashPassword('emp1234')
  const emps = [['سامر (موظف)', 70], ['رنا (موظفة)', 60], ['ليث (موظف)', 55]].map(([name, w], i) => ({ id: 'u_sim' + i, name, phone: '05999991' + (10 + i), passHash: ph, role: 'employee', active: true, dailyWage: w, createdAt: now, updatedAt: 0 } as unknown as User))
  await saveMany(emps.map((row) => ({ tbl: 'users' as const, row })))
  S.notes.push(`بيانات: ${cats.length} تصنيف، 60 موديل، ${items.length - 60} مقاس/لون، ${sups.length} تجار، 80 زبون، 3 موظفين`)
}

// ===== baseline من حالة البرنامج الحالية =====
async function baseline() {
  const st = await loadStock()
  for (const [v, lm] of st) for (const [l, q] of lm) M.stock.set(sk(v, l), q)
  for (const [k, v] of await accountBalances()) M.acc.set(k, v)
  for (const [k, v] of await customerBalances()) M.cust.set(k, v)
  for (const t of await db().supTx.toArray()) if (!t.deleted) add(M.supLedger, t.supplierId, t.amount)
  for (const [k, v] of await workerBalances()) M.worker.set(k, v.balance)
}

// ===== مقارنة =====
function cmp(name: string, app: Map<string, number>, model: Map<string, number>, out: string[]) {
  const keys = new Set([...app.keys(), ...model.keys()])
  let bad = 0
  for (const k of keys) {
    const a = round2(app.get(k) || 0), m = round2(model.get(k) || 0)
    if (Number.isNaN(a) || Math.abs(a - m) > 0.011) { bad++; if (bad <= 5) out.push(`${name} ${k}: البرنامج=${a} المتوقع=${m}`) }
  }
  if (bad > 5) out.push(`${name}: ${bad} فروقات إجمالاً`)
  return bad
}

async function checkpoint(label: string) {
  const out: string[] = []
  const st = await loadStock()
  const appStock = new Map<string, number>()
  let neg = 0
  for (const [v, lm] of st) for (const [l, q] of lm) { appStock.set(sk(v, l), q); if (q < 0) neg++ }
  let bad = cmp('مخزون', appStock, M.stock, out)
  bad += cmp('حساب', await accountBalances(), M.acc, out)
  bad += cmp('زبون', await customerBalances(), M.cust, out)
  const wb = new Map([...(await workerBalances())].map(([k, v]) => [k, v.balance]))
  bad += cmp('عامل', wb, M.worker, out)
  // التجار: الدفتر + ثمن المباع من التصريف
  const sups = (await db().suppliers.toArray()).filter((s) => !s.deleted)
  const appSup = new Map<string, number>(), modSup = new Map<string, number>()
  const prods = await db().products.toArray()
  const consignProd = new Map(prods.filter((p) => p.consign).map((p) => [p.id, p.supplierId]))
  const owed = new Map<string, number>()
  for (const s of await db().sales.toArray()) if (!s.voided && !s.deleted) for (const l of s.lines) { const sid = consignProd.get(l.productId); if (sid) add(owed, sid, l.qty * l.cost) }
  for (const s of sups) {
    const x = await supplierStats(s.id)
    appSup.set(s.id, x.balance)
    modSup.set(s.id, round2((M.supLedger.get(s.id) || 0) + (owed.get(s.id) || 0)))
    if (Number.isNaN(x.profit) || Number.isNaN(x.stockValue)) out.push('تاجر ' + s.name + ': NaN بالإحصائيات')
  }
  bad += cmp('تاجر', appSup, modSup, out)
  // سلامة الفواتير
  let badSales = 0
  for (const s of await db().sales.toArray()) {
    if (s.deleted) continue
    const sub = round2(s.lines.reduce((a, l) => a + l.qty * l.price, 0))
    const paid = round2(s.payments.reduce((a, p) => a + p.amount, 0))
    const total = round2(sub - (sub > 0 ? s.discount : 0))
    if (sub !== s.subtotal || total !== s.total || Math.abs(round2(paid + s.debt) - s.total) > 0.011 || s.lines.some((l) => !Number.isFinite(l.price) || !Number.isFinite(l.cost))) {
      badSales++; if (badSales <= 3) out.push(`فاتورة ${s.no}: مجموع=${s.subtotal}/${sub} صافي=${s.total}/${total} مدفوع+دين=${round2(paid + s.debt)}`)
    }
  }
  bad += badSales
  const outbox = await db().outbox.count()
  const line = `${label}: ${bad === 0 ? '✅ كل الأرصدة مطابقة' : '❌ ' + bad + ' فرق'} · قطع بالسالب ${neg} · بانتظار الرفع ${outbox}`
  S.checkpoints.push(line)
  S.mismatches.push(...out)
  console.log('[sim]', line, out)
  return bad
}

// ===== أدوات العمليات =====
let D: { locs: string[]; shop: string; whs: string[]; products: Product[]; variants: Variant[]; vByP: Map<string, Variant[]>; custs: Customer[]; sups: Supplier[]; emps: User[]; mgr: User; accs: string[]; banks: string[]; cats: string[] }
const sales: Sale[] = [] // فواتير بيع (للمرتجع والإلغاء)
const returned = new Set<string>() // فواتير صار عليها مرتجع (ما نلغيها)
const purchases: Purchase[] = []
const expenses: Expense[] = []

async function load() {
  const locs = (await db().locations.toArray()).filter((l) => !l.deleted && l.active)
  const products = (await db().products.toArray()).filter((p) => !p.deleted && p.code.startsWith('S-'))
  const variants = (await db().variants.toArray()).filter((v) => !v.deleted && products.some((p) => p.id === v.productId))
  const vByP = new Map<string, Variant[]>()
  for (const v of variants) vByP.set(v.productId, [...(vByP.get(v.productId) || []), v])
  const users = (await db().users.toArray()).filter((u) => !u.deleted && u.active)
  const accounts = (await db().accounts.toArray()).filter((a) => !a.deleted && a.active)
  D = {
    locs: locs.map((l) => l.id), shop: locs.find((l) => l.kind === 'shop')!.id, whs: locs.filter((l) => l.kind === 'warehouse').map((l) => l.id),
    products, variants, vByP,
    custs: (await db().customers.toArray()).filter((c) => !c.deleted),
    sups: (await db().suppliers.toArray()).filter((s) => !s.deleted && products.some((p) => p.supplierId === s.id)),
    emps: users.filter((u) => u.role === 'employee'), mgr: users.find((u) => u.id === useSession.getState().user!.id)!,
    accs: accounts.filter((a) => a.kind !== 'person').map((a) => a.id), banks: accounts.filter((a) => a.kind === 'bank' || a.kind === 'wallet').map((a) => a.id),
    cats: (await db().expenseCats.toArray()).filter((c) => !c.deleted).map((c) => c.id)
  }
}
const asUser = (u: User) => useSession.setState({ user: u })
const qty = (v: string, l: string) => M.stock.get(sk(v, l)) || 0
const freshProduct = async (id: string) => (await db().products.get(id))!

// ----- شراء -----
async function opPurchase(sup: Supplier, big = false) {
  const prods = D.products.filter((p) => p.supplierId === sup.id)
  if (!prods.length) return
  const mode = prods[0].consign ? 'consign' : 'purchase'
  const chosen = big ? prods : [...prods].sort(() => rnd() - 0.5).slice(0, ri(1, 4))
  const lines = []
  for (const p of chosen) for (const v of D.vByP.get(p.id) || []) if (big || chance(0.6)) lines.push({ variantId: v.id, productId: p.id, qty: big ? ri(4, 10) : ri(2, 8), cost: round2((await freshProduct(p.id)).cost * (0.9 + rnd() * 0.2)) })
  if (!lines.length) return
  const sub = round2(lines.reduce((a, l) => a + l.qty * l.cost, 0))
  const discount = chance(0.3) ? Math.round(sub * 0.05) : 0
  const shipping = chance(0.4) ? ri(10, 60) : 0
  const total = round2(sub - discount + shipping)
  const paid = mode === 'purchase' && chance(0.6) ? (chance(0.5) ? total : Math.round(total * rnd())) : 0
  const loc = big ? pick(D.whs) : pick(D.locs)
  const acc = pick(['acc_cash', 'acc_cash', 'acc_bop'])
  const p = await commitPurchase({ supplierId: sup.id, mode, invoiceNo: 'INV-' + ri(1000, 9999), date: vday(), locationId: loc, lines, discount, shipping, paid, payAccountId: acc })
  purchases.push(p)
  for (const l of lines) add(M.stock, sk(l.variantId, loc), l.qty)
  if (mode === 'purchase') { add(M.supLedger, sup.id, p.total); if (paid) { add(M.supLedger, sup.id, -paid); add(M.acc, acc, -paid) } }
  if (Math.abs(p.total - total) > 0.011) err(`فاتورة شراء: الإجمالي ${p.total} بدل ${total}`)
  count(mode === 'purchase' ? 'فاتورة شراء' : 'استلام تصريف')
}

// ----- بيع / مرتجع / تبديل -----
function availableLines(loc: string, n: number): SaleLine[] {
  const out: SaleLine[] = []
  for (let t = 0; t < 30 && out.length < n; t++) {
    const v = pick(D.variants)
    if (qty(v.id, loc) - out.filter((l) => l.variantId === v.id).reduce((a, l) => a + l.qty, 0) <= 0) continue
    const p = D.products.find((x) => x.id === v.productId)!
    const ex = out.find((l) => l.variantId === v.id)
    if (ex) { ex.qty++; continue }
    out.push({ variantId: v.id, productId: p.id, code: p.code, name: p.name, label: v.size + ' / ' + v.color, qty: 1, price: p.price, listPrice: p.price, minPrice: p.minPrice, cost: 0 })
  }
  return out
}

async function finishSale(lines: SaleLine[], loc: string, opts: { forceDebt?: boolean } = {}) {
  for (const l of lines) l.cost = (await freshProduct(l.productId)).cost || 0 // مثل الشاشة: التكلفة وقت البيع
  // تعديل سعر أحياناً (فوق/تحت أقل سعر)
  for (const l of lines) if (l.qty > 0 && chance(0.08)) l.price = chance(0.5) ? Math.round(l.minPrice * 0.9) : l.price - 5
  const sub = round2(lines.reduce((a, l) => a + l.qty * l.price, 0))
  const discount = sub > 0 && chance(0.12) ? Math.min(ri(5, 20), Math.floor(sub / 4)) : 0
  const total = round2(sub - (sub > 0 ? discount : 0))
  const payments: SalePayment[] = []
  let customer: { id?: string; name: string; phone: string } | undefined
  const r = rnd()
  if (total >= 0) {
    if (opts.forceDebt || r < 0.12) { // جزء دين
      const c = chance(0.7) ? pick(D.custs) : null
      customer = c ? { id: c.id, name: c.name, phone: c.phone } : { name: pick(FIRST) + ' ' + pick(LAST), phone: phone() }
      const part = chance(0.4) ? 0 : Math.floor(total * rnd())
      if (part) payments.push({ accountId: 'acc_cash', amount: part })
    } else if (r < 0.35) { // تحويل كامل أو مختلط
      const bank = pick(D.banks)
      const tr = chance(0.5) ? total : Math.floor(total * (0.3 + rnd() * 0.6))
      if (total - tr > 0) payments.push({ accountId: 'acc_cash', amount: round2(total - tr) })
      payments.push({ accountId: bank, amount: tr, payerName: chance(0.5) ? pick(FIRST) : undefined, payerPhone: chance(0.3) ? phone() : undefined })
    } else if (r < 0.40) { // محفظة موظف
      const u = pick(D.emps)
      payments.push({ accountId: await personAccount(u), amount: total })
      M.acc.has('acc_u_' + u.id) || M.acc.set('acc_u_' + u.id, M.acc.get('acc_u_' + u.id) || 0)
    } else payments.push({ accountId: 'acc_cash', amount: total })
    if (chance(0.15) && !customer) { const c = pick(D.custs); customer = { id: c.id, name: c.name, phone: c.phone } }
  }
  return { sub, discount, total, payments, customer }
}

async function opSale() {
  const loc = chance(0.85) ? D.shop : pick(D.whs)
  const lines = availableLines(loc, ri(1, 4))
  if (!lines.length) return opPurchase(pick(D.sups))
  const f = await finishSale(lines, loc)
  const s = await commitSale({ locationId: loc, lines, discount: f.discount, payments: f.payments, customer: f.customer })
  applySale(s)
  sales.push(s)
  count('بيع')
}

function applySale(s: Sale) {
  for (const l of s.lines) add(M.stock, sk(l.variantId, s.locationId), -l.qty)
  for (const p of s.payments) add(M.acc, p.accountId, p.amount)
  if (s.customerId && Math.abs(s.debt) > 0.001) add(M.cust, s.customerId, s.debt)
  const expectedDebt = round2(s.total - s.payments.reduce((a, p) => a + p.amount, 0))
  if (Math.abs(expectedDebt - s.debt) > 0.011) err(`فاتورة ${s.no}: الدين ${s.debt} بدل ${expectedDebt}`)
  if (Math.abs(s.debt) > 0.001 && !s.customerId) err(`فاتورة ${s.no}: دين بدون زبون`)
  if (!D.custs.some((c) => c.id === s.customerId) && s.customerId) D.custs.push({ id: s.customerId, name: s.customerName || '', phone: '', createdAt: 0, updatedAt: 0 })
}

async function opReturn(exchange: boolean) {
  const cand = sales.filter((s) => !s.voided && s.kind === 'sale' && !returned.has(s.id) && s.lines.some((l) => l.qty > 0))
  if (!cand.length) return opSale()
  const orig = pick(cand.slice(-300))
  const back = orig.lines.filter((l) => l.qty > 0).slice(0, ri(1, 2)).map((l) => ({ ...l, qty: -Math.min(l.qty, ri(1, l.qty)) }))
  let lines = back
  if (exchange) lines = [...back, ...availableLines(orig.locationId, ri(1, 2))]
  for (const l of lines) if (l.qty > 0) l.cost = (await freshProduct(l.productId)).cost || 0
  const sub = round2(lines.reduce((a, l) => a + l.qty * l.price, 0))
  const payments: SalePayment[] = []
  const customer = orig.customerId ? { id: orig.customerId, name: orig.customerName || '', phone: '' } : chance(0.3) ? (() => { const c = pick(D.custs); return { id: c.id, name: c.name, phone: c.phone } })() : undefined
  if (sub >= 0) payments.push({ accountId: 'acc_cash', amount: sub })
  else if (!customer || chance(0.6)) payments.push({ accountId: 'acc_cash', amount: sub }) // إرجاع كاش
  // else: رصيد للزبون (بدون دفعات)
  const s = await commitSale({ locationId: orig.locationId, lines, discount: 0, payments, customer, returnOf: orig.id })
  returned.add(orig.id)
  applySale(s)
  sales.push(s)
  count(exchange ? 'تبديل' : 'مرتجع')
}

async function opVoid() {
  const cand = sales.filter((s) => !s.voided && !returned.has(s.id) && s.kind === 'sale')
  if (!cand.length) return
  const s = pick(cand.slice(-100))
  asUser(D.mgr)
  await voidSale(s, 'تجربة إلغاء')
  s.voided = true
  for (const l of s.lines) add(M.stock, sk(l.variantId, s.locationId), l.qty)
  for (const p of s.payments) add(M.acc, p.accountId, -p.amount)
  if (s.customerId && Math.abs(s.debt) > 0.001) add(M.cust, s.customerId, -s.debt)
  count('إلغاء فاتورة')
}

// محاولة إلغاء فاتورة عليها مرتجع: لازم البرنامج يرفض
async function opVoidReturned() {
  const cand = sales.filter((s) => !s.voided && returned.has(s.id) && s.kind === 'sale')
  if (!cand.length) return
  const s = pick(cand)
  asUser(D.mgr)
  try { await voidSale(s, 'تجربة') ; err(`فاتورة ${s.no} عليها مرتجع وانلغت! (لازم ينرفض)`) ; s.voided = true
    for (const l of s.lines) add(M.stock, sk(l.variantId, s.locationId), l.qty)
    for (const p of s.payments) add(M.acc, p.accountId, -p.amount)
    if (s.customerId && Math.abs(s.debt) > 0.001) add(M.cust, s.customerId, -s.debt)
  } catch { count('رفض إلغاء فاتورة عليها مرتجع ✓') }
}

// ----- زبائن -----
async function opCollect() {
  const debtors = D.custs.filter((c) => (M.cust.get(c.id) || 0) > 1)
  if (!debtors.length) return
  const c = (await db().customers.get(pick(debtors).id))!
  const bal = M.cust.get(c.id)!
  const amt = chance(0.5) ? bal : Math.max(1, Math.floor(bal * rnd()))
  const acc = chance(0.7) ? 'acc_cash' : pick(D.banks)
  await collectPayment(c, acc, amt, undefined, { name: chance(0.3) ? c.name : undefined })
  add(M.cust, c.id, -amt); add(M.acc, acc, amt)
  count('سداد زبون')
}
async function opCashDebt() {
  const c = (await db().customers.get(pick(D.custs).id))!
  const transfer = chance(0.3)
  const acc = transfer ? pick(D.banks) : 'acc_cash'
  const amt = ri(20, 300)
  await addCashDebt(c, acc, amt, transfer ? 'debt_transfer' : 'debt_cash')
  add(M.cust, c.id, amt); add(M.acc, acc, -amt)
  count('دين نقدي/تحويل')
}

// ----- تجار -----
async function opPaySupplier() {
  const owing = D.sups.filter((s) => (M.supLedger.get(s.id) || 0) > 50)
  const s = owing.length ? pick(owing) : pick(D.sups)
  const amt = ri(100, 800)
  const acc = chance(0.6) ? 'acc_cash' : 'acc_bop'
  await paySupplier(s, acc, amt)
  add(M.supLedger, s.id, -amt); add(M.acc, acc, -amt)
  count('دفعة تاجر')
}
async function opSupplierReturn() {
  const s = pick(D.sups)
  const loc = pick(D.locs)
  const lines: { variantId: string; productId: string; qty: number; cost: number }[] = []
  for (const p of D.products.filter((x) => x.supplierId === s.id)) for (const v of D.vByP.get(p.id) || []) if (qty(v.id, loc) > 1 && chance(0.15) && lines.length < 4) lines.push({ variantId: v.id, productId: p.id, qty: 1, cost: (await freshProduct(p.id)).cost })
  if (!lines.length) return
  await returnToSupplier(s, loc, lines)
  const consign = D.products.find((p) => p.id === lines[0].productId)!.consign
  for (const l of lines) add(M.stock, sk(l.variantId, loc), -l.qty)
  if (!consign) add(M.supLedger, s.id, -round2(lines.reduce((a, l) => a + l.qty * l.cost, 0)))
  count('مرتجع لتاجر')
}
async function opVoidPurchase() {
  const cand = purchases.filter((p) => !p.voided && p.lines.every((l) => qty(l.variantId, p.locationId) >= l.qty))
  if (!cand.length) return
  const p = pick(cand)
  await voidPurchase(p, 'تجربة إلغاء')
  p.voided = true
  for (const l of p.lines) add(M.stock, sk(l.variantId, p.locationId), -l.qty)
  if (p.mode === 'purchase') { add(M.supLedger, p.supplierId, -p.total); if (p.paid && p.payAccountId) { add(M.supLedger, p.supplierId, p.paid); add(M.acc, p.payAccountId, p.paid) } }
  count('إلغاء فاتورة شراء')
}

// ----- مخزون -----
async function opTransfer() {
  const from = pick(D.whs), to = chance(0.7) ? D.shop : pick(D.whs.filter((w) => w !== from).concat(D.shop))
  const lines: { variantId: string; productId: string; qty: number }[] = []
  for (let t = 0; t < 20 && lines.length < 5; t++) {
    const v = pick(D.variants)
    const have: number = qty(v.id, from) - lines.filter((l) => l.variantId === v.id).reduce((a, l) => a + l.qty, 0)
    if (have > 0 && !lines.some((l) => l.variantId === v.id)) lines.push({ variantId: v.id, productId: v.productId, qty: ri(1, Math.min(have, 4)) })
  }
  if (!lines.length) return
  await doTransfer(from, to, lines)
  for (const l of lines) { add(M.stock, sk(l.variantId, from), -l.qty); add(M.stock, sk(l.variantId, to), l.qty) }
  count('تحويل مخزون')
}
async function opCount() {
  const loc = pick(D.locs)
  const vs = [...D.variants].sort(() => rnd() - 0.5).slice(0, ri(5, 15))
  const lines = vs.map((v) => { const e = qty(v.id, loc); return { variantId: v.id, productId: v.productId, expected: e, counted: Math.max(0, e + (chance(0.2) ? ri(-2, 1) : 0)) } })
  await applyCount(loc, lines, 'partial')
  for (const l of lines) add(M.stock, sk(l.variantId, loc), l.counted - l.expected)
  count('جرد')
}
async function opDamage() {
  const v = pick(D.variants), loc = pick(D.locs)
  if (qty(v.id, loc) <= 0) return
  await addMoves([{ variantId: v.id, productId: v.productId, qty: -1 }], loc, 'damage', 'تالف')
  add(M.stock, sk(v.id, loc), -1)
  count('تالف')
}

// ----- صندوق -----
async function opMoney() {
  const r = rnd()
  if (r < 0.4) {
    const bank = pick(D.banks), amt = ri(50, 400)
    const [from, to] = chance(0.5) ? ['acc_cash', bank] : [bank, 'acc_cash']
    await moveMoney(from, to, amt)
    add(M.acc, from, -amt); add(M.acc, to, amt)
    count('تحويل بين حسابات')
  } else if (r < 0.7) {
    const amt = ri(200, 2000)
    await depositWithdraw('acc_cash', amt, 'إيداع رأس مال')
    add(M.acc, 'acc_cash', amt); count('إيداع')
  } else {
    const amt = ri(100, 800), acc = pick(['acc_cash', 'acc_bop'])
    await depositWithdraw(acc, -amt, 'سحب للمالك')
    add(M.acc, acc, -amt); count('سحب')
  }
}
async function opCloseDay() {
  const bals = await accountBalances()
  const lines = D.accs.map((a) => ({ accountId: a, expected: bals.get(a) || 0, actual: round2((bals.get(a) || 0) + (a === 'acc_cash' && chance(0.3) ? ri(-10, 5) : 0)) }))
  await closeDay(vday(), lines)
  for (const l of lines) add(M.acc, l.accountId, round2(l.actual - l.expected))
  count('إقفال يوم')
}

// ----- عمال ومصروفات -----
async function opAttendanceDay() {
  for (const u of D.emps) {
    const st = chance(0.85) ? 'present' : chance(0.5) ? 'half' : 'absent'
    const prev = await db().attendance.get(`att_${vday()}_${u.id}`)
    await setAttendance(u, vday(), st)
    const w = st === 'present' ? u.dailyWage || 0 : st === 'half' ? round2((u.dailyWage || 0) / 2) : 0
    add(M.worker, u.id, w - (prev && !prev.deleted ? prev.wage : 0))
    count('حضور')
  }
}
async function opAdvance() {
  const u = pick(D.emps), amt = ri(20, 100)
  await giveAdvance(u, amt, 'acc_cash')
  add(M.worker, u.id, -amt); add(M.acc, 'acc_cash', -amt); count('سلفة')
}
async function opPayroll() {
  for (const u of D.emps) {
    const wallet = M.acc.get('acc_u_' + u.id) || 0
    if (wallet > 0) { await walletToSalary(u, wallet); add(M.worker, u.id, -wallet); add(M.acc, 'acc_u_' + u.id, -wallet); count('خصم محفظة من الراتب') }
    const bal = M.worker.get(u.id) || 0
    if (bal > 0) { await payWorker(u, bal, 'acc_cash'); add(M.worker, u.id, -bal); add(M.acc, 'acc_cash', -bal); count('صرف راتب') }
  }
}
async function opWorkerAdjust() {
  const u = pick(D.emps), bonus = chance(0.6), amt = ri(10, 50)
  await workerAdjust(u, amt, bonus ? 'bonus' : 'deduct', bonus ? 'مكافأة' : 'تأخير')
  add(M.worker, u.id, bonus ? amt : -amt); count(bonus ? 'مكافأة' : 'خصم عامل')
}
async function opExpense() {
  const amt = ri(5, 250), acc = chance(0.85) ? 'acc_cash' : 'acc_bop'
  await addExpense({ day: vday(), categoryId: pick(D.cats), amount: amt, accountId: acc, note: chance(0.3) ? 'ملاحظة' : undefined })
  const known = new Set(expenses.map((e) => e.id))
  const e = (await db().expenses.where('day').equals(vday()).toArray()).find((x) => !known.has(x.id) && x.amount === amt)
  if (e) expenses.push(e)
  add(M.acc, acc, -amt); count('مصروف')
}
async function opDeleteExpense() {
  const e = expenses.filter((x) => !x.deleted).pop()
  if (!e) return
  await deleteExpense(e); e.deleted = true
  add(M.acc, e.accountId, e.amount); count('حذف مصروف')
}

// ===== التشغيل =====
const OPS: [number, () => Promise<any>][] = [
  [58, opSale], [0.6, opVoidReturned], [5, () => opReturn(false)], [4, () => opReturn(true)], [1.2, opVoid],
  [4, opCollect], [1.5, opCashDebt], [2.5, () => opPurchase(pick(D.sups))], [1.5, opPaySupplier], [0.8, opSupplierReturn], [0.3, opVoidPurchase],
  [3, opTransfer], [0.8, opCount], [0.6, opDamage], [2.5, opMoney], [3, opExpense], [0.3, opDeleteExpense], [1, opAdvance], [0.6, opWorkerAdjust]
]
const W = OPS.reduce((a, o) => a + o[0], 0)
function pickOp() { let r = rnd() * W; for (const [w, f] of OPS) if ((r -= w) <= 0) return f; return opSale }

export async function run(total = 5000, days = 60) {
  S.target = total; S.started = realNow()
  try {
    const mgr = useSession.getState().user!
    if (!(await db().products.where('code').equals('S-101').count())) await seedData()
    await load()
    await baseline()
    await checkpoint('قبل البدء')
    useVirtualClock(realNow() - days * 86400000)
    // مخزون افتتاحي: فاتورة كبيرة من كل تاجر
    for (const s of D.sups) { asUser(mgr); await opPurchase(s, true); S.op++ }
    const perDay = Math.ceil(total / days)
    let lastDay = ''
    let nextCheck = 500
    while (S.op < total) {
      const day = vday()
      if (day !== lastDay) {
        // بداية يوم: فتح الساعة 10 الصبح، حضور
        lastDay = day
        asUser(mgr)
        await opAttendanceDay(); S.op++
        if (new Date(vt).getDay() === 4) { await opPayroll(); S.op++ }
      }
      // البائع: موظف عشوائي غالباً
      asUser(chance(0.75) ? pick(D.emps) : mgr)
      const f = pickOp()
      if ([opVoid, opVoidReturned, opPaySupplier, opSupplierReturn, opVoidPurchase, opMoney, opCount, opAdvance, opWorkerAdjust, opDeleteExpense].includes(f as any)) asUser(mgr)
      try { await f() } catch (e: any) { err(`عملية ${S.op}: ${e?.message || e}`) }
      S.op++
      tick((10 * 60) / perDay) // نوزع اليوم على 10 ساعات
      if (vday() !== day || new Date(vt).getHours() >= 21) {
        asUser(mgr)
        await opCloseDay(); S.op++
        const n = new Date(vt); n.setDate(n.getDate() + (n.getHours() >= 21 ? 1 : 0)); n.setHours(10, 0, 0, 0); if (n.getTime() > vt) vt = n.getTime()
      }
      if (S.op >= nextCheck) { nextCheck += 500; asUser(mgr); await checkpoint(`بعد ${S.op} عملية (${vday()})`) }
      if (vt > realNow() - 3600000) vt = realNow() - 3600000 // ما نطلع على المستقبل
    }
    asUser(mgr)
  } catch (e: any) {
    err('توقف: ' + (e?.stack || e))
  } finally {
    Date.now = realNow
    const mgr = (await db().users.toArray()).find((u) => u.role === 'manager' && u.phone === '0599999001')
    if (mgr) asUser(mgr)
    await checkpoint('النهاية')
    S.finished = realNow()
    S.running = false
  }
}
