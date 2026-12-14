import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, save, uid, todayId, round2, normPhone } from '../../db/db'
import { loadStock, qtyOf, variantLabel } from '../../db/inventory'
import { ensureAccounts } from '../../db/sales'
import { commitPurchase, paySupplier, purchaseTotals, returnToSupplier, supplierBalances, supplierOpening, supplierStats, voidPurchase } from '../../db/suppliers'
import type { Product, Purchase, Supplier, SupTx, Variant } from '../../db/types'
import { useSession } from '../../store/session'
import { logActivity } from '../../db/activity'
import { PickVariant } from '../items/PickVariant'
import { Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'

const inp = { background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', padding: 6, borderRadius: 8, textAlign: 'center' as const }

// التجار والفواتير (للمدير فقط)
export default function SuppliersPage() {
  const suppliers = (useLiveQuery(() => db().suppliers.toArray(), []) || []).filter((s) => !s.deleted)
  const balances = useLiveQuery(() => supplierBalances(), [suppliers.length]) || new Map()
  const [open, setOpen] = useState<Supplier | 'new' | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => { void ensureAccounts() }, [])
  const list = suppliers.filter((s) => !q.trim() || s.name.includes(q.trim())).sort((a, b) => (balances.get(b.id) || 0) - (balances.get(a.id) || 0))
  const total = round2([...balances.values()].filter((b) => b > 0).reduce((a, b) => a + b, 0))
  return (
    <>
      <div className="page-title">
        <h1>🚚 التجار والفواتير</h1>
        <button className="btn inline" onClick={() => setOpen('new')}>➕ تاجر</button>
      </div>
      <div className="card accent center" style={{ marginBottom: 12 }}>
        <div>المستحق علينا لكل التجار</div>
        <div style={{ fontSize: '1.8rem', fontWeight: 900 }}>{total} ₪</div>
      </div>
      <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 اسم التاجر" />
      {list.length === 0 && <div className="empty">أضف أول تاجر</div>}
      {list.map((s) => {
        const b = balances.get(s.id) || 0
        return (
          <div key={s.id} className="cust" onClick={() => setOpen(s)}>
            <div><div className="name">{s.name}</div><div className="meta" dir="ltr" style={{ textAlign: 'right' }}>{s.phone}</div></div>
            <div className={'bal ' + (b > 0 ? 'neg' : b < 0 ? 'pos' : 'muted')}>{Math.abs(b)} ₪<small>{b > 0 ? 'له علينا' : b < 0 ? 'لنا عنده' : 'مسدّد'}</small></div>
          </div>
        )
      })}
      {open === 'new' && <EditSupplier onClose={() => setOpen(null)} />}
      {open && open !== 'new' && <SupplierSheet supplier={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function EditSupplier({ supplier, onClose }: { supplier?: Supplier; onClose: () => void }) {
  const [name, setName] = useState(supplier?.name || '')
  const [phone, setPhone] = useState(supplier?.phone || '')
  const [notes, setNotes] = useState(supplier?.notes || '')
  async function submit() {
    if (!name.trim()) return toast.err('أدخل الاسم')
    await save('suppliers', { ...(supplier || { id: 'sup_' + uid(), createdAt: Date.now(), updatedAt: 0 }), name: name.trim(), phone: normPhone(phone) || undefined, notes: notes.trim() || undefined } as Supplier)
    await logActivity('sup.edit', `${supplier ? 'تعديل' : 'إضافة'} تاجر: ${name.trim()}`)
    toast.ok('تم الحفظ')
    onClose()
  }
  return (
    <Sheet title={supplier ? 'تعديل تاجر' : 'تاجر جديد'} onClose={onClose}>
      <div className="field"><label>الاسم</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label>الجوال</label><input dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
      <div className="field"><label>ملاحظات</label><input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      <button className="btn" onClick={submit}>حفظ</button>
    </Sheet>
  )
}

const TX: Record<SupTx['kind'], string> = { purchase: '🧾 فاتورة شراء', payment: '💵 دفعة', return: '↩️ مرتجع', opening: '📌 رصيد افتتاحي', adjust: '✏️ تسوية', void: '❌ إلغاء' }

function SupplierSheet({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const s = useLiveQuery(() => db().suppliers.get(supplier.id), [supplier.id]) || supplier
  const txs = (useLiveQuery(() => db().supTx.where('supplierId').equals(s.id).sortBy('createdAt'), [s.id]) || []).filter((t) => !t.deleted)
  const purchases = (useLiveQuery(() => db().purchases.where('supplierId').equals(s.id).reverse().sortBy('createdAt'), [s.id]) || []).filter((p) => !p.deleted)
  const stats = useLiveQuery(() => supplierStats(s.id), [s.id, txs.length, purchases.length])
  const accounts = (useLiveQuery(() => db().accounts.toArray(), []) || []).filter((a) => !a.deleted && a.active)
  const [tab, setTab] = useState<'sum' | 'goods' | 'tx' | 'inv'>('sum')
  const [mode, setMode] = useState<'purchase' | 'consign' | 'pay' | 'return' | 'opening' | 'edit' | null>(null)
  const [openInv, setOpenInv] = useState<Purchase | null>(null)

  if (mode === 'purchase' || mode === 'consign') return <PurchaseForm supplier={s} mode={mode} onClose={() => setMode(null)} />
  if (mode === 'return') return <ReturnForm supplier={s} onClose={() => setMode(null)} />
  if (mode === 'edit') return <EditSupplier supplier={s} onClose={() => setMode(null)} />

  let run = 0
  const rows = txs.map((t) => ({ t, bal: (run = round2(run + t.amount)) }))

  return (
    <Sheet title={'🚚 ' + s.name} onClose={onClose}>
      {stats && (
        <div className="card center" style={{ marginBottom: 12 }}>
          <div className="muted">{stats.balance > 0 ? 'المستحق له علينا' : stats.balance < 0 ? 'لنا عنده' : 'الحساب مسدّد'}</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 900 }} className={stats.balance > 0 ? 'neg' : 'pos'}>{Math.abs(stats.balance)} ₪</div>
          {stats.consignOwed > 0 && <div className="muted" style={{ fontSize: '0.8rem' }}>منها {stats.consignOwed} ₪ ثمن بضاعة تصريف انباعت</div>}
        </div>
      )}
      {!mode && (
        <div className="grid-menu" style={{ marginBottom: 12 }}>
          <div className="tile" onClick={() => setMode('purchase')}><span className="ic">🧾</span>فاتورة شراء</div>
          <div className="tile" onClick={() => setMode('consign')}><span className="ic">📦</span>استلام تصريف</div>
          <div className="tile" onClick={() => setMode('pay')}><span className="ic">💵</span>دفعة للتاجر</div>
          <div className="tile" onClick={() => setMode('return')}><span className="ic">↩️</span>مرتجع للتاجر</div>
          <div className="tile" onClick={() => setMode('opening')}><span className="ic">📌</span>رصيد افتتاحي</div>
          <div className="tile" onClick={() => setMode('edit')}><span className="ic">✏️</span>تعديل</div>
        </div>
      )}
      {(mode === 'pay' || mode === 'opening') && <PayForm supplier={s} mode={mode} accounts={accounts} balance={stats?.balance || 0} onClose={() => setMode(null)} />}

      <div className="seg" style={{ marginBottom: 10 }}>
        <button className={tab === 'sum' ? 'on' : ''} onClick={() => setTab('sum')}>ملخص</button>
        <button className={tab === 'goods' ? 'on' : ''} onClick={() => setTab('goods')}>بضاعته</button>
        <button className={tab === 'inv' ? 'on' : ''} onClick={() => setTab('inv')}>الفواتير</button>
        <button className={tab === 'tx' ? 'on' : ''} onClick={() => setTab('tx')}>كشف</button>
      </div>
      {tab === 'sum' && stats && (
        <div className="kpi-grid">
          <div className="kpi"><div className="kpi-label">قطع استلمناها</div><div className="kpi-value">{stats.bought}</div></div>
          <div className="kpi"><div className="kpi-label">قطع انباعت</div><div className="kpi-value">{stats.sold}</div></div>
          <div className="kpi"><div className="kpi-label">باقي بالمخزون</div><div className="kpi-value">{stats.inStock}</div></div>
          <div className="kpi"><div className="kpi-label">قيمة الباقي (تكلفة)</div><div className="kpi-value">{stats.stockValue} ₪</div></div>
          <div className="kpi"><div className="kpi-label">مبيعات بضاعته</div><div className="kpi-value">{stats.revenue} ₪</div></div>
          <div className="kpi"><div className="kpi-label">ربحنا منه</div><div className="kpi-value pos">{round2(stats.profit)} ₪</div></div>
        </div>
      )}
      {tab === 'goods' && stats && (
        <table className="qty-grid">
          <thead><tr><th>الصنف</th><th>استلام</th><th>مباع</th><th>باقي</th><th>الربح</th></tr></thead>
          <tbody>
            {stats.products.map((r) => (
              <tr key={r.p.id}>
                <td style={{ textAlign: 'right' }}>{r.p.consign ? '📦 ' : ''}{r.p.name}<div className="muted" style={{ fontSize: '0.72rem' }}>#{r.p.code} · تكلفة {r.p.cost}</div></td>
                <td>{r.bought}</td><td>{r.sold}</td><td>{r.stock}</td><td className="pos">{round2(r.revenue - r.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {tab === 'inv' && (
        <>
          {purchases.length === 0 && <div className="empty">لا يوجد فواتير</div>}
          {purchases.map((p) => (
            <div key={p.id} className={'tx' + (p.voided ? ' reversed' : '')} style={{ cursor: 'pointer' }} onClick={() => setOpenInv(p)}>
              <div className="tx-top"><span className="tx-title">{p.mode === 'consign' ? '📦 تصريف' : '🧾 شراء'} {p.invoiceNo || ''}{p.voided ? ' (ملغاة)' : ''}</span><b>{p.total} ₪</b></div>
              <div className="tx-body">{p.date} · {p.lines.reduce((a, l) => a + l.qty, 0)} قطعة{p.paid ? ` · مدفوع ${p.paid}` : ''}</div>
            </div>
          ))}
        </>
      )}
      {tab === 'tx' && (
        <>
          {stats && stats.consignOwed > 0 && <div className="banner info">بضاعة التصريف تنحسب على التاجر لما تنباع: {stats.consignOwed} ₪ لحد الآن</div>}
          {rows.length === 0 && <div className="empty">لا يوجد حركات</div>}
          {[...rows].reverse().map(({ t, bal }) => (
            <div key={t.id} className="tx">
              <div className="tx-top"><span className="tx-title">{TX[t.kind]}</span><b className={t.amount > 0 ? 'neg' : 'pos'}>{t.amount > 0 ? '+' : ''}{t.amount} ₪</b></div>
              <div className="tx-body">{new Date(t.createdAt).toLocaleDateString('ar')}{t.accountId ? ' · ' + (accounts.find((a) => a.id === t.accountId)?.name || '') : ''}{t.note ? ' · ' + t.note : ''}<span style={{ float: 'left' }}>الرصيد: {bal}</span></div>
            </div>
          ))}
        </>
      )}
      {openInv && <PurchaseView p={openInv} onClose={() => setOpenInv(null)} />}
    </Sheet>
  )
}

function PayForm({ supplier, mode, accounts, balance, onClose }: { supplier: Supplier; mode: 'pay' | 'opening'; accounts: { id: string; name: string }[]; balance: number; onClose: () => void }) {
  const [amount, setAmount] = useState(mode === 'pay' && balance > 0 ? String(balance) : '')
  const [acc, setAcc] = useState('acc_cash')
  const [note, setNote] = useState('')
  async function submit() {
    const n = Number(amount)
    if (!n) return toast.err('أدخل المبلغ')
    if (mode === 'pay') await paySupplier(supplier, acc, Math.abs(n), note || undefined)
    else await supplierOpening(supplier, n, note || undefined)
    toast.ok('تم التسجيل')
    onClose()
  }
  return (
    <div className="card">
      <h3 style={{ marginBottom: 10 }}>{mode === 'pay' ? '💵 دفعة للتاجر' : '📌 رصيد افتتاحي (موجب = له علينا)'}</h3>
      <div className="row2">
        <div className="field"><label>المبلغ ₪</label><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.-]/g, ''))} autoFocus /></div>
        {mode === 'pay' && <div className="field"><label>من حساب</label><select value={acc} onChange={(e) => setAcc(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>}
      </div>
      <div className="field"><label>ملاحظة</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="btn-row"><button className="btn" onClick={submit}>تسجيل</button><button className="btn ghost" onClick={onClose}>إلغاء</button></div>
    </div>
  )
}

interface PLine { variantId: string; productId: string; name: string; label: string; qty: number; cost: number }

function PurchaseForm({ supplier, mode, onClose }: { supplier: Supplier; mode: 'purchase' | 'consign'; onClose: () => void }) {
  const locs = (useLiveQuery(() => db().locations.toArray(), []) || []).filter((l) => !l.deleted && l.active)
  const accounts = (useLiveQuery(() => db().accounts.toArray(), []) || []).filter((a) => !a.deleted && a.active)
  const [loc, setLoc] = useState('')
  const [no, setNo] = useState('')
  const [date, setDate] = useState(todayId())
  const [lines, setLines] = useState<PLine[]>([])
  const [discount, setDiscount] = useState('')
  const [shipping, setShipping] = useState('')
  const [paid, setPaid] = useState('')
  const [acc, setAcc] = useState('acc_cash')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const locId = loc || locs.find((l) => l.kind === 'warehouse')?.id || locs[0]?.id || ''
  const t = purchaseTotals(lines, Number(discount) || 0, Number(shipping) || 0)

  function onPick(v: Variant, p: Product) {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.variantId === v.id)
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l))
      return [...ls, { variantId: v.id, productId: p.id, name: p.name, label: variantLabel(v), qty: 1, cost: p.cost || 0 }]
    })
  }
  // تعبئة كل مقاسات موديل دفعة واحدة بنفس التكلفة
  const set = (i: number, p: Partial<PLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)))

  async function submit() {
    if (!lines.length) return toast.err('أضف قطع')
    if (lines.some((l) => !(l.cost > 0))) return toast.err('في قطعة بدون تكلفة')
    const pd = Number(paid) || 0
    if (pd > t.total) return toast.err('المدفوع أكبر من الفاتورة')
    setBusy(true)
    try {
      await commitPurchase({ supplierId: supplier.id, mode, invoiceNo: no.trim() || undefined, date, locationId: locId, lines, discount: Number(discount) || 0, shipping: Number(shipping) || 0, paid: pd, payAccountId: acc, note: note.trim() || undefined })
      toast.ok('تم حفظ الفاتورة وإدخال البضاعة للمخزون')
      onClose()
    } catch (e: any) { toast.err(e.message) } finally { setBusy(false) }
  }

  return (
    <Sheet title={(mode === 'purchase' ? '🧾 فاتورة شراء — ' : '📦 استلام تصريف — ') + supplier.name} onClose={onClose}>
      {mode === 'consign' && <div className="banner info">بضاعة تصريف: ما بتنحسب علينا إلا لما تنباع، والباقي بنرجعه للتاجر.</div>}
      <div className="row2">
        <div className="field"><label>رقم فاتورة التاجر</label><input value={no} onChange={(e) => setNo(e.target.value)} /></div>
        <div className="field"><label>التاريخ</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      <div className="field"><label>تدخل البضاعة على</label><select value={locId} onChange={(e) => setLoc(e.target.value)}>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
      <p className="muted" style={{ marginBottom: 6 }}>الصنف لازم يكون معرّف بالأصناف أولاً (بمقاساته وألوانه). امسح أو ابحث:</p>
      <PickVariant onPick={onPick} continuous />
      {lines.map((l, i) => (
        <div key={i} className="line">
          <div className="grow"><b>{l.name}</b><div className="muted" style={{ fontSize: '0.8rem' }}>{l.label}</div></div>
          <label className="muted" style={{ fontSize: '0.75rem' }}>عدد<input inputMode="numeric" value={l.qty} style={{ ...inp, width: 50, display: 'block' }} onChange={(e) => set(i, { qty: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
          <label className="muted" style={{ fontSize: '0.75rem' }}>تكلفة<input inputMode="decimal" value={l.cost || ''} style={{ ...inp, width: 60, display: 'block' }} onChange={(e) => {
            const c = Number(e.target.value.replace(/[^\d.]/g, '')) || 0
            setLines(lines.map((x, j) => (j === i || (x.productId === l.productId && x.cost === l.cost) ? { ...x, cost: c } : x)))
          }} /></label>
          <button className="chip" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      {lines.length > 0 && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="toggle-row"><span>المجموع ({lines.reduce((a, l) => a + l.qty, 0)} قطعة)</span><b>{t.subtotal} ₪</b></div>
          <div className="row2" style={{ marginTop: 8 }}>
            <div className="field"><label>خصم التاجر</label><input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value.replace(/[^\d.]/g, ''))} /></div>
            <div className="field"><label>نقل / شحن</label><input inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value.replace(/[^\d.]/g, ''))} /></div>
          </div>
          <div className="toggle-row" style={{ fontSize: '1.2rem' }}><b>الإجمالي</b><b>{t.total} ₪</b></div>
          {(Number(discount) || Number(shipping)) ? <div className="muted" style={{ fontSize: '0.8rem' }}>الخصم والنقل بيتوزعوا على تكلفة القطع (×{round2(t.factor)})</div> : null}
          {mode === 'purchase' && (
            <div className="row2" style={{ marginTop: 10 }}>
              <div className="field"><label>دفعنا الآن</label><input inputMode="decimal" value={paid} placeholder="0" onChange={(e) => setPaid(e.target.value.replace(/[^\d.]/g, ''))} /></div>
              <div className="field"><label>من حساب</label><select value={acc} onChange={(e) => setAcc(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
            </div>
          )}
          {mode === 'purchase' && <div className="muted">الباقي على الحساب: {round2(t.total - (Number(paid) || 0))} ₪</div>}
          <div className="field" style={{ marginTop: 8 }}><label>ملاحظة</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <button className="btn green" disabled={busy} onClick={submit}>✅ حفظ وإدخال للمخزون</button>
        </div>
      )}
    </Sheet>
  )
}

function ReturnForm({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const locs = (useLiveQuery(() => db().locations.toArray(), []) || []).filter((l) => !l.deleted && l.active)
  const stock = useLiveQuery(() => loadStock(), []) || new Map()
  const [loc, setLoc] = useState('')
  const [lines, setLines] = useState<PLine[]>([])
  const [note, setNote] = useState('')
  const locId = loc || locs[0]?.id || ''
  function onPick(v: Variant, p: Product) {
    if (p.supplierId !== supplier.id && !confirm(`${p.name} مش مسجّل على ${supplier.name} — متابعة؟`)) return
    setLines((ls) => {
      const i = ls.findIndex((l) => l.variantId === v.id)
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l))
      return [...ls, { variantId: v.id, productId: p.id, name: p.name, label: variantLabel(v), qty: 1, cost: p.cost || 0 }]
    })
  }
  async function submit() {
    if (!lines.length) return toast.err('أضف قطع')
    await returnToSupplier(supplier, locId, lines.map((l) => ({ variantId: l.variantId, productId: l.productId, qty: l.qty, cost: l.cost })), note || undefined)
    toast.ok('تم المرتجع')
    onClose()
  }
  const total = round2(lines.reduce((a, l) => a + l.qty * l.cost, 0))
  return (
    <Sheet title={'↩️ مرتجع لـ' + supplier.name} onClose={onClose}>
      <div className="field"><label>تطلع البضاعة من</label><select value={locId} onChange={(e) => setLoc(e.target.value)}>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
      <PickVariant onPick={onPick} stock={stock} locationId={locId} continuous />
      {lines.map((l, i) => (
        <div key={i} className="line">
          <div className="grow"><b>{l.name}</b><div className="muted" style={{ fontSize: '0.8rem' }}>{l.label} · متوفر {qtyOf(stock, l.variantId, locId)}</div></div>
          <input inputMode="numeric" value={l.qty} style={{ ...inp, width: 50 }} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value.replace(/\D/g, '')) || 0 } : x)))} />
          <span className="muted">× {l.cost}</span>
          <button className="chip" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      {lines.length > 0 && (
        <>
          <div className="toggle-row" style={{ margin: '10px 0' }}><b>قيمة المرتجع (بالتكلفة)</b><b>{total} ₪</b></div>
          <div className="field"><label>ملاحظة</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <button className="btn" onClick={submit}>تأكيد المرتجع</button>
        </>
      )}
    </Sheet>
  )
}

function PurchaseView({ p, onClose }: { p: Purchase; onClose: () => void }) {
  const live = useLiveQuery(() => db().purchases.get(p.id), [p.id]) || p
  const products = useLiveQuery(() => db().products.bulkGet([...new Set(live.lines.map((l) => l.productId))]), [live.id]) || []
  const variants = useLiveQuery(() => db().variants.bulkGet(live.lines.map((l) => l.variantId)), [live.id]) || []
  const user = useSession((s) => s.user)
  async function doVoid() {
    const r = prompt('سبب إلغاء الفاتورة؟')
    if (!r?.trim()) return
    await voidPurchase(live, r.trim())
    toast.ok('تم الإلغاء')
  }
  return (
    <Sheet title={(live.mode === 'consign' ? '📦 تصريف ' : '🧾 شراء ') + (live.invoiceNo || '')} onClose={onClose}>
      {live.voided && <div className="banner err">ملغاة — {live.note}</div>}
      <div className="muted" style={{ marginBottom: 8 }}>{live.date}</div>
      <table className="qty-grid" style={{ marginBottom: 10 }}>
        <thead><tr><th>الصنف</th><th>عدد</th><th>سعر</th><th>تكلفة فعلية</th></tr></thead>
        <tbody>
          {live.lines.map((l, i) => (
            <tr key={i}>
              <td style={{ textAlign: 'right' }}>{products.find((x) => x?.id === l.productId)?.name}<div className="muted" style={{ fontSize: '0.72rem' }}>{variants[i] ? variantLabel(variants[i]!) : ''}</div></td>
              <td>{l.qty}</td><td>{l.cost}</td><td>{l.unitCost}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="toggle-row"><span>المجموع</span><b>{live.subtotal}</b></div>
      {live.discount > 0 && <div className="toggle-row"><span>خصم</span><b>−{live.discount}</b></div>}
      {live.shipping > 0 && <div className="toggle-row"><span>نقل</span><b>+{live.shipping}</b></div>}
      <div className="toggle-row" style={{ fontSize: '1.15rem' }}><b>الإجمالي</b><b>{live.total} ₪</b></div>
      {live.paid > 0 && <div className="toggle-row"><span>مدفوع</span><b>{live.paid} ₪</b></div>}
      {live.note && !live.voided && <p className="muted">{live.note}</p>}
      {!live.voided && user && <button className="btn red" style={{ marginTop: 12 }} onClick={doVoid}>إلغاء الفاتورة (يرجع المخزون والحساب)</button>}
    </Sheet>
  )
}
