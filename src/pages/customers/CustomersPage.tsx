import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, save, uid, normPhone, round2 } from '../../db/db'
import { customerBalances, collectPayment, addCashDebt, adjustCustomer, ensureAccounts } from '../../db/sales'
import type { Customer, CustTx } from '../../db/types'
import { useSession, isManager } from '../../store/session'
import { logActivity } from '../../db/activity'
import { Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'

export default function CustomersPage() {
  const customers = useLiveQuery(() => db().customers.toArray(), []) || []
  const balances = useLiveQuery(() => customerBalances(), []) || new Map()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<'all' | 'debt' | 'credit'>('debt')
  const [open, setOpen] = useState<Customer | 'new' | null>(null)
  useEffect(() => { void ensureAccounts() }, [])

  const term = q.trim().toLowerCase()
  const nterm = normPhone(q)
  const list = customers
    .filter((c) => !c.deleted)
    .map((c) => ({ c, b: balances.get(c.id) || 0 }))
    .filter(({ c }) => !term || c.name.toLowerCase().includes(term) || (nterm && c.phone.includes(nterm)))
    .filter(({ b }) => term || filter === 'all' || (filter === 'debt' ? b > 0.001 : b < -0.001))
    .sort((a, b) => b.b - a.b)
  const totalDebt = round2([...balances.values()].filter((b) => b > 0).reduce((s, b) => s + b, 0))
  const totalCredit = round2([...balances.values()].filter((b) => b < 0).reduce((s, b) => s - b, 0))

  return (
    <>
      <div className="page-title">
        <h1>🧾 الزبائن والديون</h1>
        <button className="btn inline" onClick={() => setOpen('new')}>➕ زبون</button>
      </div>
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        <div className="kpi"><div className="kpi-label">ديون على الزبائن</div><div className="kpi-value neg">{totalDebt} ₪</div></div>
        <div className="kpi"><div className="kpi-label">أرصدة للزبائن</div><div className="kpi-value pos">{totalCredit} ₪</div></div>
      </div>
      <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 الاسم أو الجوال" />
      <div className="seg" style={{ marginBottom: 12 }}>
        <button className={filter === 'debt' ? 'on' : ''} onClick={() => setFilter('debt')}>عليهم دين</button>
        <button className={filter === 'credit' ? 'on' : ''} onClick={() => setFilter('credit')}>لهم رصيد</button>
        <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>الكل</button>
      </div>
      {list.length === 0 && <div className="empty">لا يوجد</div>}
      {list.map(({ c, b }) => (
        <div key={c.id} className="cust" onClick={() => setOpen(c)}>
          <div>
            <div className="name">{c.name}</div>
            <div className="meta" dir="ltr" style={{ textAlign: 'right' }}>{c.phone}</div>
          </div>
          <div className={'bal ' + (b > 0 ? 'neg' : b < 0 ? 'pos' : 'muted')}>
            {Math.abs(b)} ₪<small>{b > 0 ? 'عليه' : b < 0 ? 'له' : 'مسدّد'}</small>
          </div>
        </div>
      ))}
      {open === 'new' && <EditCustomer onClose={() => setOpen(null)} />}
      {open && open !== 'new' && <CustomerSheet customer={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function EditCustomer({ customer, onClose }: { customer?: Customer; onClose: () => void }) {
  const [name, setName] = useState(customer?.name || '')
  const [phone, setPhone] = useState(customer?.phone || '')
  const [notes, setNotes] = useState(customer?.notes || '')
  async function submit() {
    const p = normPhone(phone)
    if (!name.trim()) return toast.err('أدخل الاسم')
    if (p.length < 9) return toast.err('رقم الجوال غير صحيح')
    const dup = (await db().customers.where('phone').equals(p).toArray()).find((c) => !c.deleted && c.id !== customer?.id)
    if (dup) return toast.err('الجوال مسجّل للزبون: ' + dup.name)
    const now = Date.now()
    await save('customers', { ...(customer || { id: 'c_' + uid(), createdAt: now, updatedAt: 0, createdBy: useSession.getState().user?.id }), name: name.trim(), phone: p, notes: notes.trim() || undefined } as Customer)
    await logActivity(customer ? 'cust.edit' : 'cust.add', `${customer ? 'تعديل' : 'إضافة'} زبون: ${name.trim()}`)
    toast.ok('تم الحفظ')
    onClose()
  }
  return (
    <Sheet title={customer ? 'تعديل زبون' : 'زبون جديد'} onClose={onClose}>
      <div className="field"><label>الاسم</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label>الجوال</label><input dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
      <div className="field"><label>ملاحظات</label><input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      <button className="btn" onClick={submit}>حفظ</button>
    </Sheet>
  )
}

const KIND_TXT: Record<CustTx['kind'], string> = {
  sale_debt: '🛍️ دين ملابس (فاتورة)', payment: '💵 سداد', credit: '📒 رصيد له', debt_cash: '💸 دين نقدي',
  debt_transfer: '🏦 دين تحويل', opening: '📌 رصيد افتتاحي', adjust: '✏️ تسوية', void: '❌ إلغاء'
}

function CustomerSheet({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const user = useSession((s) => s.user)!
  const mgr = isManager(user)
  const c = useLiveQuery(() => db().customers.get(customer.id), [customer.id]) || customer
  const txs = (useLiveQuery(() => db().custTx.where('customerId').equals(c.id).sortBy('createdAt'), [c.id]) || []).filter((t) => !t.deleted)
  const accounts = (useLiveQuery(() => db().accounts.toArray(), []) || []).filter((a) => !a.deleted && a.active).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const users = useLiveQuery(() => db().users.toArray(), []) || []
  const [action, setAction] = useState<'pay' | 'debt' | 'opening' | 'edit' | null>(null)
  const [amount, setAmount] = useState('')
  const [acc, setAcc] = useState('acc_cash')
  const [debtKind, setDebtKind] = useState<'debt_cash' | 'debt_transfer'>('debt_cash')
  const [note, setNote] = useState('')
  const [payer, setPayer] = useState('')

  let run = 0
  const rows = txs.map((t) => ({ t, bal: (run = round2(run + t.amount)) }))
  const balance = run

  async function submit() {
    const n = Number(amount)
    if (!n) return toast.err('أدخل المبلغ')
    if (action === 'pay') await collectPayment(c, acc, Math.abs(n), note || undefined, { name: payer || undefined })
    else if (action === 'debt') await addCashDebt(c, acc, Math.abs(n), debtKind, note || undefined)
    else if (action === 'opening') await adjustCustomer(c, n, 'opening', note || undefined)
    toast.ok('تم التسجيل')
    setAction(null)
    setAmount('')
    setNote('')
    setPayer('')
  }

  if (action === 'edit') return <EditCustomer customer={c} onClose={() => setAction(null)} />

  function printStatement() {
    const w = window.open('', '_blank')
    if (!w) return
    w.document.write(`<html dir="rtl"><head><title>كشف حساب ${c.name}</title><style>body{font-family:Tahoma;padding:20px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #999;padding:6px;text-align:right}</style></head><body>
      <h2>كشف حساب: ${c.name} — ${c.phone}</h2><p>${new Date().toLocaleString('ar')}</p>
      <table><tr><th>التاريخ</th><th>البيان</th><th>المبلغ</th><th>الرصيد</th></tr>
      ${rows.map(({ t, bal }) => `<tr><td>${new Date(t.createdAt).toLocaleDateString('ar')}</td><td>${KIND_TXT[t.kind]}${t.note ? ' — ' + t.note : ''}</td><td>${t.amount}</td><td>${bal}</td></tr>`).join('')}
      </table><h3>الرصيد النهائي: ${balance > 0 ? 'عليه ' + balance : balance < 0 ? 'له ' + -balance : '0'} ₪</h3></body></html>`)
    w.document.close()
    w.print()
  }

  return (
    <Sheet title={c.name} onClose={onClose}>
      <div className="muted" dir="ltr" style={{ textAlign: 'right', marginBottom: 8 }}>{c.phone}</div>
      <div className="card center" style={{ marginBottom: 12 }}>
        <div className="muted">{balance > 0 ? 'عليه دين' : balance < 0 ? 'له رصيد' : 'الحساب مسدّد'}</div>
        <div style={{ fontSize: '1.8rem', fontWeight: 900 }} className={balance > 0 ? 'neg' : balance < 0 ? 'pos' : ''}>{Math.abs(balance)} ₪</div>
      </div>
      {!action && (
        <div className="grid-menu" style={{ marginBottom: 12 }}>
          <div className="tile" onClick={() => { setAction('pay'); setAmount(balance > 0 ? String(balance) : '') }}><span className="ic">💵</span>سداد</div>
          <div className="tile" onClick={() => setAction('debt')}><span className="ic">💸</span>دين نقدي / تحويل</div>
          {mgr && <div className="tile" onClick={() => setAction('opening')}><span className="ic">📌</span>رصيد افتتاحي</div>}
          <div className="tile" onClick={() => setAction('edit')}><span className="ic">✏️</span>تعديل البيانات</div>
          <div className="tile" onClick={printStatement}><span className="ic">🖨️</span>كشف حساب</div>
        </div>
      )}
      {action && (
        <div className="card">
          <h3 style={{ marginBottom: 10 }}>{action === 'pay' ? '💵 سداد من الزبون' : action === 'debt' ? '💸 دين جديد (يخرج المبلغ من الحساب)' : '📌 رصيد افتتاحي (موجب = عليه، سالب = له)'}</h3>
          {action === 'debt' && (
            <div className="seg" style={{ marginBottom: 10 }}>
              <button className={debtKind === 'debt_cash' ? 'on' : ''} onClick={() => { setDebtKind('debt_cash'); setAcc('acc_cash') }}>💵 نقدي</button>
              <button className={debtKind === 'debt_transfer' ? 'on' : ''} onClick={() => { setDebtKind('debt_transfer'); setAcc(accounts.find((a) => a.kind !== 'cash')?.id || '') }}>🏦 تحويل</button>
            </div>
          )}
          <div className="row2">
            <div className="field"><label>المبلغ ₪</label><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.-]/g, ''))} autoFocus /></div>
            {action !== 'opening' && (
              <div className="field">
                <label>{action === 'pay' ? 'استلمنا على' : 'من حساب'}</label>
                <select value={acc} onChange={(e) => setAcc(e.target.value)}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            )}
          </div>
          {action === 'pay' && acc !== 'acc_cash' && <div className="field"><label>اسم المحوِّل (اختياري)</label><input value={payer} onChange={(e) => setPayer(e.target.value)} /></div>}
          <div className="field"><label>ملاحظة</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div className="btn-row">
            <button className="btn" onClick={submit}>تسجيل</button>
            <button className="btn ghost" onClick={() => setAction(null)}>إلغاء</button>
          </div>
        </div>
      )}
      <h3 style={{ margin: '6px 0 8px' }}>الحركات</h3>
      {rows.length === 0 && <div className="empty">لا يوجد حركات</div>}
      {[...rows].reverse().map(({ t, bal }) => (
        <div key={t.id} className="tx">
          <div className="tx-top">
            <span className="tx-title">{KIND_TXT[t.kind]}</span>
            <b className={t.amount > 0 ? 'neg' : 'pos'}>{t.amount > 0 ? '+' : ''}{t.amount} ₪</b>
          </div>
          <div className="tx-body">
            {new Date(t.createdAt).toLocaleString('ar')} · {users.find((u) => u.id === t.createdBy)?.name || ''}
            {t.accountId ? ' · ' + (accounts.find((a) => a.id === t.accountId)?.name || '') : ''}{t.note ? ' · ' + t.note : ''}
            <span style={{ float: 'left' }}>الرصيد: {bal}</span>
          </div>
        </div>
      ))}
    </Sheet>
  )
}
