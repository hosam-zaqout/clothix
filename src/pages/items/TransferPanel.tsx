import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db'
import { loadStock, qtyOf, variantLabel, doTransfer } from '../../db/inventory'
import type { Product, Variant } from '../../db/types'
import { PickVariant } from './PickVariant'
import { toast } from '../../ui/toast'

interface Line { v: Variant; p: Product; qty: number }

// تحويل بضاعة بين المحل والمخازن
export default function TransferPanel() {
  const locs = (useLiveQuery(() => db().locations.toArray(), []) || []).filter((l) => !l.deleted && l.active).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const stock = useLiveQuery(() => loadStock(), []) || new Map()
  const transfers = useLiveQuery(() => db().transfers.orderBy('createdAt').reverse().limit(15).toArray(), []) || []
  const users = useLiveQuery(() => db().users.toArray(), []) || []
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const fromId = from || locs.find((l) => l.kind === 'warehouse')?.id || locs[0]?.id || ''
  const toId = to || locs.find((l) => l.id !== fromId && l.kind === 'shop')?.id || locs.find((l) => l.id !== fromId)?.id || ''
  const name = (id: string) => locs.find((l) => l.id === id)?.name || '—'

  function add(v: Variant, p: Product) {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.v.id === v.id)
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l))
      return [{ v, p, qty: 1 }, ...ls]
    })
  }
  const setQty = (id: string, qty: number) => setLines((ls) => ls.map((l) => (l.v.id === id ? { ...l, qty: Math.max(0, qty) } : l)).filter((l) => l.qty > 0))

  async function submit() {
    if (!fromId || !toId || fromId === toId) return toast.err('اختر موقعين مختلفين')
    if (!lines.length) return toast.err('أضف قطع للتحويل')
    const short = lines.filter((l) => l.qty > qtyOf(stock, l.v.id, fromId))
    if (short.length && !confirm(`الكمية بـ${name(fromId)} أقل من المطلوب لـ ${short.length} صنف. متابعة؟`)) return
    setBusy(true)
    try {
      await doTransfer(fromId, toId, lines.map((l) => ({ variantId: l.v.id, productId: l.p.id, qty: l.qty })), note || undefined)
      toast.ok('تم التحويل')
      setLines([])
      setNote('')
    } finally {
      setBusy(false)
    }
  }

  if (locs.length < 2) return <div className="empty">لازم يكون عندك موقعين على الأقل (محل ومخزن) — أضفهم من «المحلات والمخازن»</div>

  const total = lines.reduce((s, l) => s + l.qty, 0)
  return (
    <>
      <div className="row2">
        <div className="field">
          <label>من</label>
          <select value={fromId} onChange={(e) => setFrom(e.target.value)}>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </div>
        <div className="field">
          <label>إلى</label>
          <select value={toId} onChange={(e) => setTo(e.target.value)}>{locs.filter((l) => l.id !== fromId).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </div>
      </div>
      <PickVariant onPick={add} stock={stock} locationId={fromId} continuous />
      {lines.map((l) => (
        <div key={l.v.id} className="line">
          <div className="grow">
            <b>{l.p.name}</b> <span className="muted">#{l.p.code}</span>
            <div className="muted" style={{ fontSize: '0.82rem' }}>{variantLabel(l.v)} · متوفر بـ{name(fromId)}: {qtyOf(stock, l.v.id, fromId)}</div>
          </div>
          <div className="stepper">
            <button onClick={() => setQty(l.v.id, l.qty - 1)}>−</button>
            <input inputMode="numeric" value={l.qty} onChange={(e) => setQty(l.v.id, Number(e.target.value.replace(/\D/g, '')) || 0)} />
            <button onClick={() => setQty(l.v.id, l.qty + 1)}>+</button>
          </div>
        </div>
      ))}
      {lines.length > 0 && (
        <>
          <div className="field" style={{ marginTop: 10 }}><input className="search" value={note} onChange={(e) => setNote(e.target.value)} placeholder="ملاحظة (اختياري)" /></div>
          <button className="btn" disabled={busy} onClick={submit}>🔁 تحويل {total} قطعة من {name(fromId)} إلى {name(toId)}</button>
        </>
      )}
      <h3 style={{ margin: '20px 0 8px' }}>آخر التحويلات</h3>
      {transfers.length === 0 && <div className="empty">لا يوجد</div>}
      {transfers.filter((t) => !t.deleted).map((t) => (
        <div key={t.id} className="tx">
          <div className="tx-top">
            <span className="tx-title">{name(t.fromId)} ← {name(t.toId)}</span>
            <b>{t.lines.reduce((s, l) => s + l.qty, 0)} قطعة</b>
          </div>
          <div className="tx-body">{users.find((u) => u.id === t.createdBy)?.name || ''} · {new Date(t.createdAt).toLocaleString('ar')}{t.note ? ' · ' + t.note : ''}</div>
        </div>
      ))}
    </>
  )
}
