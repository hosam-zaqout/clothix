import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, todayId, round2 } from '../../db/db'
import { voidSale, returnable, returnsOf } from '../../db/sales'
import type { Sale } from '../../db/types'
import { useSession, isManager } from '../../store/session'
import { Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'
import SellScreen from './SellScreen'
import { useCart } from './cart'

export default function SellPage() {
  const [tab, setTab] = useState<'sell' | 'list'>('sell')
  const n = useCart((s) => s.lines.length)
  return (
    <>
      <div className="tabbar">
        <button className={'tabbar-item' + (tab === 'sell' ? ' active' : '')} onClick={() => setTab('sell')}>🛒 فاتورة {n ? `(${n})` : ''}</button>
        <button className={'tabbar-item' + (tab === 'list' ? ' active' : '')} onClick={() => setTab('list')}>🧾 الفواتير</button>
      </div>
      {tab === 'sell' ? <SellScreen /> : <Invoices onReturn={() => setTab('sell')} />}
    </>
  )
}

const KIND: Record<Sale['kind'], string> = { sale: 'بيع', return: 'مرتجع', exchange: 'تبديل' }

function Invoices({ onReturn }: { onReturn: () => void }) {
  const user = useSession((s) => s.user)!
  const mgr = isManager(user)
  const [day, setDay] = useState(todayId())
  const [who, setWho] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Sale | null>(null)
  const users = useLiveQuery(() => db().users.toArray(), []) || []
  const rows = useLiveQuery(async () => {
    if (q.trim()) return db().sales.filter((s) => s.no.includes(q.trim().toUpperCase()) || (s.customerName || '').includes(q.trim())).limit(50).toArray()
    const start = new Date(day + 'T00:00:00').getTime()
    return db().sales.where('createdAt').between(start, start + 86400000).reverse().toArray()
  }, [day, q]) || []
  const list = rows.filter((s) => !s.deleted && (!who || s.createdBy === who))
  const live = list.filter((s) => !s.voided)
  const sum = round2(live.reduce((s, x) => s + x.total, 0))
  const profit = round2(live.reduce((s, x) => s + x.lines.reduce((a, l) => a + l.qty * (l.price - l.cost), 0) - (x.subtotal > 0 ? x.discount : 0), 0))
  const uname = (id: string) => users.find((u) => u.id === id)?.name || (id === 'dev' ? 'المطوّر' : '')

  return (
    <>
      <div className="row2">
        <div className="field" style={{ marginBottom: 8 }}><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>
        <div className="field" style={{ marginBottom: 8 }}>
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">كل الموظفين</option>
            {users.filter((u) => !u.deleted).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
      </div>
      <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 رقم الفاتورة أو اسم الزبون" />
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        <div className="kpi"><div className="kpi-label">الفواتير</div><div className="kpi-value">{live.length}</div></div>
        <div className="kpi"><div className="kpi-label">الصافي</div><div className="kpi-value">{sum} ₪</div></div>
        {mgr && <div className="kpi"><div className="kpi-label">الربح</div><div className="kpi-value pos">{profit} ₪</div></div>}
      </div>
      {list.length === 0 && <div className="empty">لا يوجد فواتير</div>}
      {list.map((s) => (
        <div key={s.id} className={'tx' + (s.voided ? ' reversed' : '')} style={{ cursor: 'pointer' }} onClick={() => setOpen(s)}>
          <div className="tx-top">
            <span className="tx-title">
              {s.flags?.length ? '⚠️ ' : ''}{KIND[s.kind]} {s.no}{s.voided ? ' (ملغاة)' : ''}
            </span>
            <b className={s.total < 0 ? 'neg' : ''}>{s.total} ₪</b>
          </div>
          <div className="tx-body">
            {new Date(s.createdAt).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })} · {uname(s.createdBy)}
            {s.customerName ? ' · 👤 ' + s.customerName : ''}{s.debt > 0 ? ` · دين ${s.debt}` : ''}
          </div>
        </div>
      ))}
      {open && <InvoiceSheet sale={open} uname={uname} mgr={mgr} onClose={() => setOpen(null)} onReturn={onReturn} />}
    </>
  )
}

function InvoiceSheet({ sale, uname, mgr, onClose, onReturn }: { sale: Sale; uname: (id: string) => string; mgr: boolean; onClose: () => void; onReturn: () => void }) {
  const accounts = useLiveQuery(() => db().accounts.toArray(), []) || []
  const locs = useLiveQuery(() => db().locations.toArray(), []) || []
  const live = useLiveQuery(() => db().sales.get(sale.id), [sale.id]) || sale
  const load = useCart((s) => s.load)
  const accName = (id: string) => accounts.find((a) => a.id === id)?.name || id

  const rets = useLiveQuery(() => returnsOf(live.id), [live.id, live.updatedAt]) || []

  async function makeReturn() {
    // ما بنرجّع أكثر من اللي انباع (ناقص اللي رجع قبل)
    const left = await returnable(live)
    const sold = live.lines.filter((l) => l.qty > 0).map((l) => {
      const n = Math.min(l.qty, Math.max(left.get(l.variantId) || 0, 0))
      left.set(l.variantId, (left.get(l.variantId) || 0) - n)
      return { ...l, qty: -n }
    }).filter((l) => l.qty < 0)
    if (!sold.length) return toast.err('كل قطع هالفاتورة رجعت من قبل')
    if (useCart.getState().lines.length && !confirm('في فاتورة مفتوحة — استبدالها؟')) return
    load(sold, live.customerId ? { id: live.customerId, name: live.customerName || '', phone: '' } : null, live.no, live.id)
    onClose()
    onReturn()
  }

  async function doVoid() {
    const reason = prompt('سبب إلغاء الفاتورة؟')
    if (!reason?.trim()) return
    try {
      await voidSale(live, reason.trim())
      toast.ok('تم إلغاء الفاتورة وإرجاع كل شي')
    } catch (e: any) { toast.err(e.message) }
  }

  const profit = round2(live.lines.reduce((a, l) => a + l.qty * (l.price - l.cost), 0) - (live.subtotal > 0 ? live.discount : 0))
  return (
    <Sheet title={`${KIND[live.kind]} ${live.no}`} onClose={onClose}>
      {live.voided && <div className="banner err">ملغاة — {live.note}</div>}
      <div className="muted" style={{ marginBottom: 10 }}>
        {new Date(live.createdAt).toLocaleString('ar')} · {uname(live.createdBy)} · 📍 {locs.find((l) => l.id === live.locationId)?.name}
        {live.customerName ? ' · 👤 ' + live.customerName : ''}
      </div>
      {live.flags?.map((f, i) => <div key={i} className="banner warn">⚠️ {f}</div>)}
      <table className="qty-grid" style={{ marginBottom: 12 }}>
        <thead><tr><th>الصنف</th><th>العدد</th><th>السعر</th><th>المجموع</th></tr></thead>
        <tbody>
          {live.lines.map((l, i) => (
            <tr key={i}>
              <td style={{ textAlign: 'right' }}>{l.qty < 0 ? '↩️ ' : ''}{l.name}<div className="muted" style={{ fontSize: '0.75rem' }}>{l.label} · #{l.code}</div></td>
              <td>{l.qty}</td>
              <td>{l.price}{l.price !== l.listPrice && <div className="muted" style={{ fontSize: '0.7rem', textDecoration: 'line-through' }}>{l.listPrice}</div>}</td>
              <td>{round2(l.qty * l.price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {live.discount > 0 && <div className="toggle-row"><span>خصم</span><b>−{live.discount} ₪</b></div>}
      <div className="toggle-row" style={{ fontSize: '1.15rem', margin: '6px 0' }}><b>الصافي</b><b>{live.total} ₪</b></div>
      {live.payments.map((p, i) => (
        <div key={i} className="toggle-row"><span>{accName(p.accountId)}{p.payerName ? ` (${p.payerName}${p.payerPhone ? ' ' + p.payerPhone : ''})` : ''}</span><b>{p.amount} ₪</b></div>
      ))}
      {live.debt > 0 && <div className="toggle-row"><span>دين على الزبون</span><b className="neg">{live.debt} ₪</b></div>}
      {live.debt < 0 && <div className="toggle-row"><span>رصيد للزبون</span><b className="pos">{-live.debt} ₪</b></div>}
      {mgr && <div className="toggle-row"><span>الربح</span><b className="pos">{profit} ₪</b></div>}
      {rets.length > 0 && <div className="banner info">عليها {rets.length} مرتجع/تبديل: {rets.map((r) => r.no).join('، ')}{mgr ? ' — للإلغاء: ألغِ المرتجع أولاً' : ''}</div>}
      {live.returnOf && <div className="muted" style={{ fontSize: '0.85rem' }}>مرتجع من فاتورة سابقة</div>}
      {!live.voided && (
        <div className="btn-row" style={{ marginTop: 14 }}>
          {live.kind !== 'return' && <button className="btn secondary" onClick={makeReturn}>↩️ مرتجع / تبديل</button>}
          {mgr && !rets.length && <button className="btn red" onClick={doVoid}>إلغاء الفاتورة</button>}
        </div>
      )}
    </Sheet>
  )
}
