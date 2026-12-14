import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, save, uid, todayId, round2 } from '../../db/db'
import { ensureAccounts } from '../../db/sales'
import { addExpense, deleteExpense, ensureExpenseCats } from '../../db/workers'
import type { ExpenseCat } from '../../db/types'
import { Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'

const monthStart = () => todayId().slice(0, 8) + '01'

export default function ExpensesPage() {
  const cats = (useLiveQuery(() => db().expenseCats.toArray(), []) || []).filter((c) => !c.deleted).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const accounts = (useLiveQuery(() => db().accounts.toArray(), []) || []).filter((a) => !a.deleted && a.active)
  const users = useLiveQuery(() => db().users.toArray(), []) || []
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(todayId())
  const [cat, setCat] = useState('')
  const [adding, setAdding] = useState(false)
  const [manage, setManage] = useState(false)
  useEffect(() => { void ensureAccounts(); void ensureExpenseCats() }, [])
  const rows = (useLiveQuery(() => db().expenses.where('day').between(from, to, true, true).reverse().sortBy('createdAt'), [from, to]) || []).filter((e) => !e.deleted && (!cat || e.categoryId === cat))
  const total = round2(rows.reduce((s, e) => s + e.amount, 0))
  const byCat = new Map<string, number>()
  for (const e of rows) byCat.set(e.categoryId, round2((byCat.get(e.categoryId) || 0) + e.amount))
  const cname = (id: string) => cats.find((c) => c.id === id)?.name || '—'

  return (
    <>
      <div className="page-title">
        <h1>💸 المصروفات</h1>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn inline secondary" onClick={() => setManage(true)}>🏷️ الأنواع</button>
          <button className="btn inline" onClick={() => setAdding(true)}>➕ مصروف</button>
        </div>
      </div>
      <div className="row2">
        <div className="field" style={{ marginBottom: 8 }}><label>من</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field" style={{ marginBottom: 8 }}><label>إلى</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <div className="card accent center" style={{ marginBottom: 12 }}>
        <div>مجموع المصروفات</div>
        <div style={{ fontSize: '1.8rem', fontWeight: 900 }}>{total} ₪</div>
      </div>
      <div className="tags" style={{ marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <button className={'chip' + (!cat ? ' on' : '')} onClick={() => setCat('')}>الكل</button>
        {cats.map((c) => <button key={c.id} className={'chip' + (cat === c.id ? ' on' : '')} onClick={() => setCat(cat === c.id ? '' : c.id)}>{c.name}{byCat.get(c.id) ? ` · ${byCat.get(c.id)}` : ''}</button>)}
      </div>
      {rows.length === 0 && <div className="empty">لا يوجد مصروفات</div>}
      {rows.map((e) => (
        <div key={e.id} className="tx">
          <div className="tx-top"><span className="tx-title">{cname(e.categoryId)}</span><b className="neg">{e.amount} ₪</b></div>
          <div className="tx-body">
            {e.day} · {accounts.find((a) => a.id === e.accountId)?.name} · {users.find((u) => u.id === e.createdBy)?.name || ''}{e.note ? ' · ' + e.note : ''}
            <button className="chip" style={{ float: 'left' }} onClick={() => confirm('حذف المصروف؟ (يرجع المبلغ للحساب)') && deleteExpense(e)}>🗑️</button>
          </div>
        </div>
      ))}
      {adding && <AddExpense cats={cats} accounts={accounts} onClose={() => setAdding(false)} />}
      {manage && <ManageCats cats={cats} onClose={() => setManage(false)} />}
    </>
  )
}

function AddExpense({ cats, accounts, onClose }: { cats: ExpenseCat[]; accounts: { id: string; name: string }[]; onClose: () => void }) {
  const [cat, setCat] = useState('')
  const [amount, setAmount] = useState('')
  const [acc, setAcc] = useState('acc_cash')
  const [day, setDay] = useState(todayId())
  const [note, setNote] = useState('')
  async function submit() {
    const n = Number(amount)
    if (!cat) return toast.err('اختر النوع')
    if (!(n > 0)) return toast.err('أدخل المبلغ')
    await addExpense({ day, categoryId: cat, amount: n, accountId: acc, note: note.trim() || undefined })
    toast.ok('تم تسجيل المصروف')
    onClose()
  }
  return (
    <Sheet title="➕ مصروف" onClose={onClose}>
      <div className="grid-menu" style={{ marginBottom: 12 }}>
        {cats.map((c) => <div key={c.id} className="tile" style={cat === c.id ? { outline: '2px solid var(--accent)' } : undefined} onClick={() => setCat(c.id)}>{c.name}</div>)}
      </div>
      <div className="row2">
        <div className="field"><label>المبلغ ₪</label><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></div>
        <div className="field"><label>من حساب</label><select value={acc} onChange={(e) => setAcc(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      </div>
      <div className="row2">
        <div className="field"><label>التاريخ</label><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>
        <div className="field"><label>ملاحظة</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
      <button className="btn" onClick={submit}>تسجيل</button>
    </Sheet>
  )
}

function ManageCats({ cats, onClose }: { cats: ExpenseCat[]; onClose: () => void }) {
  const [name, setName] = useState('')
  return (
    <Sheet title="🏷️ أنواع المصروفات" onClose={onClose}>
      {cats.map((c) => (
        <div key={c.id} className="line">
          <div className="grow">{c.name}</div>
          <button className="chip" onClick={() => { const n = prompt('الاسم الجديد', c.name); if (n?.trim()) void save('expenseCats', { ...c, name: n.trim() }) }}>✏️</button>
          <button className="chip" onClick={() => confirm('حذف النوع؟') && save('expenseCats', { ...c, deleted: true })}>🗑️</button>
        </div>
      ))}
      <div className="row2" style={{ marginTop: 10 }}>
        <input className="search" style={{ marginBottom: 0 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="نوع جديد" />
        <button className="btn sm" onClick={async () => { if (!name.trim()) return; await save('expenseCats', { id: 'ec_' + uid(), name: name.trim(), sort: cats.length + 1, createdAt: Date.now(), updatedAt: 0 } as ExpenseCat); setName('') }}>إضافة</button>
      </div>
    </Sheet>
  )
}
