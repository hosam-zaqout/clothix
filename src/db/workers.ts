import { db, save, saveMany, uid, round2, type SyncTable } from './db'
import type { Attendance, Base, Expense, ExpenseCat, MoneyTx, User, WorkerTx } from './types'
import { useSession } from '../store/session'
import { logActivity } from './activity'

type Item = { tbl: SyncTable; row: Base }
const me = () => useSession.getState().user?.id || ''
const now = () => Date.now()

function wtx(userId: string, amount: number, kind: WorkerTx['kind'], extra: Partial<WorkerTx> = {}): Item {
  return { tbl: 'workerTx', row: { id: 'wt_' + uid(), userId, amount: round2(amount), kind, createdBy: me(), createdAt: now(), updatedAt: 0, ...extra } as WorkerTx }
}
function money(accountId: string, amount: number, kind: MoneyTx['kind'], extra: Partial<MoneyTx> = {}): Item {
  return { tbl: 'moneyTx', row: { id: 'mt_' + uid(), accountId, amount: round2(amount), kind, createdBy: me(), createdAt: now(), updatedAt: 0, ...extra } as MoneyTx }
}

// ===== الحضور =====
export async function setAttendance(u: User, day: string, status: Attendance['status'] | null) {
  const id = `att_${day}_${u.id}`
  const ex = await db().attendance.get(id)
  if (status === null) {
    if (ex && !ex.deleted) await save('attendance', { ...ex, deleted: true })
    return
  }
  const full = u.dailyWage || 0
  const wage = status === 'present' ? full : status === 'half' ? round2(full / 2) : 0
  await save('attendance', { id, day, userId: u.id, status, wage, createdBy: me(), createdAt: ex?.createdAt || now(), updatedAt: ex?.updatedAt || 0, deleted: false } as Attendance)
}

// ===== رصيد العامل =====
export interface WorkerBalance {
  earned: number // مجموع اليوميات
  days: number
  taken: number // سلف + صرف + خصومات
  balance: number // المستحق له الآن
  sinceDays: number // أيام بعد آخر صرف
}

export async function workerBalances(): Promise<Map<string, WorkerBalance>> {
  const [att, txs] = await Promise.all([db().attendance.toArray(), db().workerTx.toArray()])
  const m = new Map<string, WorkerBalance>()
  const get = (id: string) => m.get(id) || (m.set(id, { earned: 0, days: 0, taken: 0, balance: 0, sinceDays: 0 }), m.get(id)!)
  const lastPay = new Map<string, number>()
  for (const t of txs) if (!t.deleted && t.kind === 'payout') lastPay.set(t.userId, Math.max(lastPay.get(t.userId) || 0, t.createdAt))
  for (const a of att) {
    if (a.deleted) continue
    const r = get(a.userId)
    r.earned += a.wage
    if (a.status !== 'absent') {
      r.days += a.status === 'half' ? 0.5 : 1
      if (new Date(a.day + 'T00:00:00').getTime() > (lastPay.get(a.userId) || 0)) r.sinceDays += a.status === 'half' ? 0.5 : 1
    }
  }
  for (const t of txs) {
    if (t.deleted) continue
    const r = get(t.userId)
    if (t.amount > 0) r.earned += t.amount
    else r.taken -= t.amount
  }
  for (const r of m.values()) {
    r.earned = round2(r.earned)
    r.taken = round2(r.taken)
    r.balance = round2(r.earned - r.taken)
  }
  return m
}

// سلفة: تطلع من حساب وتنخصم تلقائياً من الراتب
export async function giveAdvance(u: User, amount: number, accountId: string, note?: string) {
  const ref = 'adv_' + uid()
  await saveMany([wtx(u.id, -amount, 'advance', { ref, accountId, note }), money(accountId, -amount, 'salary', { ref, note: 'سلفة ' + u.name })])
  await logActivity('worker.advance', `سلفة ${amount} ₪ لـ${u.name}`, { ref })
}

// صرف الراتب (عادة الخميس)
export async function payWorker(u: User, amount: number, accountId: string, note?: string) {
  const ref = 'pay_' + uid()
  await saveMany([wtx(u.id, -amount, 'payout', { ref, accountId, note }), money(accountId, -amount, 'salary', { ref, note: 'راتب ' + u.name })])
  await logActivity('worker.pay', `صرف راتب ${amount} ₪ لـ${u.name}`, { ref })
}

// مكافأة / خصم / رصيد افتتاحي (بدون حركة مال)
export async function workerAdjust(u: User, amount: number, kind: 'bonus' | 'deduct' | 'opening', note?: string) {
  await saveMany([wtx(u.id, kind === 'deduct' ? -Math.abs(amount) : amount, kind, { note })])
  const t = kind === 'bonus' ? 'مكافأة' : kind === 'deduct' ? 'خصم' : 'رصيد افتتاحي'
  await logActivity('worker.' + kind, `${t} ${Math.abs(amount)} ₪ لـ${u.name}${note ? ': ' + note : ''}`, { flag: kind === 'deduct' })
}

// تحويل وصل على محفظة الموظف → ينخصم من راتبه (المال يعتبر مستلم)
export async function walletToSalary(u: User, amount: number) {
  const ref = 'wl_' + uid()
  await saveMany([
    wtx(u.id, -amount, 'wallet', { ref, accountId: 'acc_u_' + u.id, note: 'مبلغ وصل على محفظته' }),
    money('acc_u_' + u.id, -amount, 'salary', { ref, note: 'خصم من راتب ' + u.name })
  ])
  await logActivity('worker.wallet', `خصم ${amount} ₪ من راتب ${u.name} (تحويلات وصلت على محفظته)`, { ref })
}

// ===== المصروفات =====
const DEFAULT_CATS = ['ضيافة', 'كهرباء', 'إنترنت', 'بضاعة تالفة', 'إضافات', 'مواصلات', 'إيجار']

export async function ensureExpenseCats() {
  if ((await db().expenseCats.count()) > 0) return
  await saveMany(DEFAULT_CATS.map((name, i) => ({ tbl: 'expenseCats' as const, row: { id: 'ec_' + (i + 1), name, sort: i + 1, createdAt: now(), updatedAt: 0 } as ExpenseCat })))
}

export async function addExpense(e: { day: string; categoryId: string; amount: number; accountId: string; note?: string }) {
  const id = 'ex_' + uid()
  const cat = await db().expenseCats.get(e.categoryId)
  await saveMany([
    { tbl: 'expenses', row: { id, ...e, createdBy: me(), createdAt: now(), updatedAt: 0 } as Expense },
    money(e.accountId, -e.amount, 'expense', { ref: id, note: cat?.name + (e.note ? ' · ' + e.note : '') })
  ])
  await logActivity('expense.add', `مصروف ${cat?.name}: ${e.amount} ₪${e.note ? ' — ' + e.note : ''}`, { ref: id })
}

export async function deleteExpense(e: Expense) {
  const mt = (await db().moneyTx.where('ref').equals(e.id).toArray()).filter((m) => !m.deleted)
  await saveMany([{ tbl: 'expenses', row: { ...e, deleted: true } }, ...mt.map((m) => ({ tbl: 'moneyTx' as const, row: { ...m, deleted: true } }))])
  await logActivity('expense.del', `حذف مصروف ${e.amount} ₪`, { flag: true, ref: e.id })
}
