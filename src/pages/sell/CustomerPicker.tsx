import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, normPhone } from '../../db/db'
import type { CartCustomer } from './cart'

// اختيار زبون مسجّل أو كتابة اسم وجوال لزبون جديد (اختياري، لازم للدين)
export function CustomerPicker({ value, onChange, balance }: { value: CartCustomer | null; onChange: (c: CartCustomer | null) => void; balance: number }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const customers = useLiveQuery(() => db().customers.toArray(), []) || []
  const term = q.trim().toLowerCase()
  const nterm = normPhone(q)
  const matches = term ? customers.filter((c) => !c.deleted && (c.name.toLowerCase().includes(term) || (nterm && c.phone.includes(nterm)))).slice(0, 6) : []

  if (value)
    return (
      <div className="line" style={{ marginBottom: 12 }}>
        <div className="grow">
          👤 <b>{value.name}</b> <span className="muted" dir="ltr">{value.phone}</span>
          {value.id ? (
            balance !== 0 && <div className={balance > 0 ? 'neg' : 'pos'} style={{ fontSize: '0.82rem' }}>{balance > 0 ? `عليه دين سابق ${balance} ₪` : `له رصيد ${-balance} ₪`}</div>
          ) : <div className="muted" style={{ fontSize: '0.8rem' }}>زبون جديد — ينحفظ تلقائياً لو صار عليه دين</div>}
        </div>
        <button className="chip" onClick={() => onChange(null)}>✕</button>
      </div>
    )

  if (!open) return <button className="btn ghost sm" style={{ marginBottom: 12 }} onClick={() => setOpen(true)}>👤 إضافة زبون (اختياري — مطلوب للدين)</button>

  return (
    <div className="card">
      <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 ابحث عن زبون مسجّل بالاسم أو الجوال" autoFocus />
      {matches.map((c) => (
        <div key={c.id} className="line" style={{ cursor: 'pointer' }} onClick={() => { onChange({ id: c.id, name: c.name, phone: c.phone }); setOpen(false) }}>
          <div className="grow"><b>{c.name}</b> <span className="muted" dir="ltr">{c.phone}</span></div>
        </div>
      ))}
      <div className="muted" style={{ margin: '8px 0' }}>أو زبون جديد:</div>
      <div className="row2">
        <input className="search" style={{ marginBottom: 0 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="الاسم" />
        <input className="search" style={{ marginBottom: 0 }} dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="الجوال" />
      </div>
      <div className="btn-row" style={{ marginTop: 10, marginBottom: 0 }}>
        <button className="btn sm" disabled={!name.trim() || normPhone(phone).length < 9} onClick={() => {
          const ex = customers.find((c) => !c.deleted && c.phone === normPhone(phone))
          onChange(ex ? { id: ex.id, name: ex.name, phone: ex.phone } : { name: name.trim(), phone: normPhone(phone) })
          setOpen(false)
        }}>تم</button>
        <button className="btn ghost sm" onClick={() => setOpen(false)}>إلغاء</button>
      </div>
    </div>
  )
}
