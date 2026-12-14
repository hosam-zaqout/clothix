import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, round2 } from '../../db/db'
import { loadStock, qtyOf, variantLabel } from '../../db/inventory'
import { commitSale, ensureAccounts, personAccount, totals, customerBalances } from '../../db/sales'
import type { Product, Sale, SalePayment, Variant } from '../../db/types'
import { useSession } from '../../store/session'
import { PickVariant } from '../items/PickVariant'
import { useCart } from './cart'
import { CustomerPicker } from './CustomerPicker'
import { toast } from '../../ui/toast'

const K_LOC = 'clothix_sell_loc'

interface TransferRow { accountId: string; amount: string; payerName: string; payerPhone: string; personId: string }

export default function SellScreen() {
  const user = useSession((s) => s.user)!
  const cart = useCart()
  const locs = (useLiveQuery(() => db().locations.toArray(), []) || []).filter((l) => !l.deleted && l.active).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const accounts = (useLiveQuery(() => db().accounts.toArray(), []) || []).filter((a) => !a.deleted && a.active && a.kind !== 'person' && a.kind !== 'cash').sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const users = (useLiveQuery(() => db().users.toArray(), []) || []).filter((u) => !u.deleted && u.active)
  const stock = useLiveQuery(() => loadStock(), []) || new Map()
  const balances = useLiveQuery(() => customerBalances(), []) || new Map()
  const [loc, setLoc] = useState(localStorage.getItem(K_LOC) || '')
  const [mode, setMode] = useState<'sell' | 'return'>('sell')
  const [cash, setCash] = useState('')
  const [transfers, setTransfers] = useState<TransferRow[]>([])
  const [refundTo, setRefundTo] = useState<'cash' | 'account' | 'credit'>('cash')
  const [refundAcc, setRefundAcc] = useState('')
  const [refundPayer, setRefundPayer] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Sale | null>(null)

  useEffect(() => { void ensureAccounts() }, [])
  const locId = locs.find((l) => l.id === loc)?.id || locs.find((l) => l.kind === 'shop')?.id || locs[0]?.id || ''

  const { subtotal, total } = totals(cart.lines, cart.discount)
  const transferSum = round2(transfers.reduce((s, t) => s + (Number(t.amount) || 0), 0))
  const cashNum = Number(cash) || 0
  const need = round2(total - transferSum) // المطلوب كاش لو دفع الباقي كله
  const cashUsed = total >= 0 ? Math.min(cashNum, Math.max(need, 0)) : 0
  const change = total >= 0 ? round2(Math.max(cashNum - Math.max(need, 0), 0)) : 0
  const remaining = total >= 0 ? round2(total - transferSum - cashUsed) : 0
  const custBal = cart.customer?.id ? balances.get(cart.customer.id) || 0 : 0

  function onPick(v: Variant, p: Product) {
    const sign = mode === 'sell' ? 1 : -1
    if (sign > 0 && qtyOf(stock, v.id, locId) <= 0) toast.info(`⚠️ ${p.name} (${variantLabel(v)}) غير متوفر بالسجل في هذا الموقع`)
    cart.add({
      variantId: v.id, productId: p.id, code: p.code, name: p.name, label: variantLabel(v), qty: sign,
      price: p.price, listPrice: p.price, minPrice: p.minPrice || 0, cost: p.cost || 0
    })
  }

  async function submit() {
    if (!cart.lines.length) return toast.err('السلة فاضية')
    if (cart.lines.some((l) => l.qty > 0 && !(l.price > 0))) return toast.err('في قطعة بدون سعر')
    const payments: SalePayment[] = []
    if (total >= 0) {
      if (cashUsed > 0) payments.push({ accountId: 'acc_cash', amount: cashUsed })
      for (const t of transfers) {
        const amount = Number(t.amount) || 0
        if (!amount) continue
        let accountId = t.accountId
        if (accountId === 'person') {
          const u = users.find((x) => x.id === t.personId)
          if (!u) return toast.err('اختر صاحب المحفظة')
          accountId = await personAccount(u)
        }
        if (!accountId) return toast.err('اختر حساب التحويل')
        payments.push({ accountId, amount, payerName: t.payerName.trim() || undefined, payerPhone: t.payerPhone.trim() || undefined })
      }
      if (transferSum > total + 0.001) return toast.err('مبلغ التحويل أكبر من المطلوب')
    } else if (refundTo === 'cash') {
      payments.push({ accountId: 'acc_cash', amount: total }) // إرجاع كاش للزبون
    } else if (refundTo === 'account') {
      const acc = refundAcc || accounts[0]?.id
      if (!acc) return toast.err('اختر الحساب اللي رح نحوّل منه')
      payments.push({ accountId: acc, amount: total, payerName: refundPayer.trim() || undefined }) // إرجاع بتحويل
    }
    const debtLeft = total >= 0 ? remaining : refundTo === 'credit' ? total : 0
    if (Math.abs(debtLeft) > 0.001 && !(cart.customer?.id || (cart.customer?.name && cart.customer.phone)))
      return toast.err(debtLeft > 0 ? `الباقي ${debtLeft} ₪ دين — أدخل اسم الزبون وجواله` : 'اختر الزبون ليضاف الرصيد لحسابه')
    setBusy(true)
    try {
      const sale = await commitSale({ locationId: locId, lines: cart.lines, discount: cart.discount, payments, customer: cart.customer || undefined, returnOf: cart.fromId })
      setDone(sale)
      cart.clear()
      setCash('')
      setTransfers([])
      setMode('sell')
    } catch (e: any) {
      toast.err(e.message)
    } finally {
      setBusy(false)
    }
  }

  if (done) return <Done sale={done} onNew={() => setDone(null)} />

  return (
    <>
      <div className="row2">
        <div className="field" style={{ marginBottom: 8 }}>
          <select value={locId} onChange={(e) => { setLoc(e.target.value); localStorage.setItem(K_LOC, e.target.value) }}>
            {locs.map((l) => <option key={l.id} value={l.id}>📍 {l.name}</option>)}
          </select>
        </div>
        <div className="seg" style={{ marginBottom: 8 }}>
          <button className={mode === 'sell' ? 'on' : ''} onClick={() => setMode('sell')}>🛒 بيع</button>
          <button className={mode === 'return' ? 'on' : ''} style={mode === 'return' ? { background: 'var(--red)', borderColor: 'var(--red)' } : undefined} onClick={() => setMode('return')}>↩️ إرجاع قطعة</button>
        </div>
      </div>
      {cart.fromInvoice && <div className="banner info">مرتجع/تبديل من الفاتورة {cart.fromInvoice} — احذف القطع اللي ما رجعت، وامسح القطع الجديدة للتبديل</div>}
      <PickVariant onPick={onPick} stock={stock} locationId={locId} continuous />

      {cart.lines.length === 0 && <div className="empty">امسح الباركود أو ابحث عن الصنف لإضافته للفاتورة</div>}
      {cart.lines.map((l, i) => {
        const below = l.qty > 0 && l.minPrice > 0 && l.price < l.minPrice
        return (
          <div key={i} className="line" style={l.qty < 0 ? { borderColor: 'var(--red)' } : below ? { borderColor: '#eab308' } : undefined}>
            <div className="grow">
              <b>{l.qty < 0 ? '↩️ ' : ''}{l.name}</b> <span className="muted">#{l.code}</span>
              <div className="muted" style={{ fontSize: '0.8rem' }}>{l.label}{l.minPrice ? ` · أقل سعر ${l.minPrice}` : ''}</div>
              {below && <div className="low" style={{ fontSize: '0.8rem' }}>⚠️ تحت أقل سعر — رح يظهر للمدير</div>}
            </div>
            <input inputMode="decimal" value={l.price} title="سعر القطعة"
              style={{ width: 64, background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', padding: 6, borderRadius: 8, textAlign: 'center' }}
              onChange={(e) => cart.setLine(i, { price: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })} />
            <div className="stepper">
              <button onClick={() => (Math.abs(l.qty) <= 1 ? cart.remove(i) : cart.setLine(i, { qty: l.qty - Math.sign(l.qty) }))}>−</button>
              <input value={Math.abs(l.qty)} inputMode="numeric" onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '')) || 1; cart.setLine(i, { qty: Math.sign(l.qty) * n }) }} />
              <button onClick={() => cart.setLine(i, { qty: l.qty + Math.sign(l.qty) })}>+</button>
            </div>
          </div>
        )
      })}

      {cart.lines.length > 0 && (
        <>
          <div className="card" style={{ marginTop: 10 }}>
            <div className="toggle-row" style={{ marginBottom: 8 }}>
              <span className="muted">المجموع</span><b>{subtotal} ₪</b>
            </div>
            {total >= 0 && (
              <div className="toggle-row" style={{ marginBottom: 8 }}>
                <span className="muted">خصم على الفاتورة</span>
                <input inputMode="decimal" value={cart.discount || ''} placeholder="0"
                  style={{ width: 90, background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', padding: 8, borderRadius: 8, textAlign: 'center' }}
                  onChange={(e) => cart.setDiscount(Number(e.target.value.replace(/[^\d.]/g, '')) || 0)} />
              </div>
            )}
            <div className="toggle-row" style={{ fontSize: '1.3rem' }}>
              <b>{total >= 0 ? 'المطلوب' : 'للزبون'}</b><b className={total < 0 ? 'neg' : ''}>{Math.abs(total)} ₪</b>
            </div>
          </div>

          <CustomerPicker value={cart.customer} onChange={cart.setCustomer} balance={custBal} />

          {total >= 0 ? (
            <div className="card">
              <h3 style={{ marginBottom: 10 }}>💵 الدفع</h3>
              <div className="toggle-row" style={{ marginBottom: 10, gap: 8 }}>
                <span>كاش</span>
                <input inputMode="decimal" value={cash} placeholder="0" onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ''))}
                  style={{ flex: 1, background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', padding: 10, borderRadius: 10, textAlign: 'center', fontSize: '1.1rem' }} />
                <button className="chip" onClick={() => setCash(String(Math.max(need, 0)))}>كامل</button>
              </div>
              {transfers.map((t, i) => (
                <div key={i} className="card" style={{ background: 'var(--surface-2)', padding: 10 }}>
                  <div className="row2">
                    <select value={t.accountId} onChange={(e) => setTransfers(transfers.map((x, j) => (j === i ? { ...x, accountId: e.target.value } : x)))}
                      style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', padding: 10, borderRadius: 10 }}>
                      {accounts.map((a) => <option key={a.id} value={a.id}>🏦 {a.name}</option>)}
                      <option value="person">👤 محفظة شخص…</option>
                    </select>
                    <input inputMode="decimal" placeholder="المبلغ" value={t.amount} onChange={(e) => setTransfers(transfers.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(/[^\d.]/g, '') } : x)))}
                      style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', padding: 10, borderRadius: 10, textAlign: 'center' }} />
                  </div>
                  {t.accountId === 'person' && (
                    <select value={t.personId} onChange={(e) => setTransfers(transfers.map((x, j) => (j === i ? { ...x, personId: e.target.value } : x)))}
                      style={{ width: '100%', marginTop: 8, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', padding: 10, borderRadius: 10 }}>
                      <option value="">— محفظة مين؟ —</option>
                      {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                  )}
                  <div className="row2" style={{ marginTop: 8 }}>
                    <input placeholder="اسم المحوِّل (اختياري)" value={t.payerName} onChange={(e) => setTransfers(transfers.map((x, j) => (j === i ? { ...x, payerName: e.target.value } : x)))}
                      style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', padding: 10, borderRadius: 10 }} />
                    <input placeholder="جوال المحوِّل (اختياري)" dir="ltr" inputMode="tel" value={t.payerPhone} onChange={(e) => setTransfers(transfers.map((x, j) => (j === i ? { ...x, payerPhone: e.target.value } : x)))}
                      style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', padding: 10, borderRadius: 10 }} />
                  </div>
                  <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setTransfers(transfers.filter((_, j) => j !== i))}>إزالة التحويل</button>
                </div>
              ))}
              <button className="btn secondary sm" onClick={() => setTransfers([...transfers, { accountId: accounts[0]?.id || 'person', amount: String(Math.max(round2(total - transferSum - cashNum), 0) || ''), payerName: '', payerPhone: '', personId: '' }])}>
                🏦 + تحويل بنكي / محفظة
              </button>
              <div style={{ marginTop: 12 }}>
                {change > 0 && <div className="toggle-row"><span>الباقي للزبون (فكّة)</span><b className="pos">{change} ₪</b></div>}
                {remaining > 0.001 && <div className="toggle-row"><span>يصير دين على الزبون</span><b className="neg">{remaining} ₪</b></div>}
              </div>
            </div>
          ) : (
            <div className="card">
              <h3 style={{ marginBottom: 10 }}>↩️ الفرق للزبون {Math.abs(total)} ₪</h3>
              <div className="seg">
                <button className={refundTo === 'cash' ? 'on' : ''} onClick={() => setRefundTo('cash')}>💵 إرجاع كاش</button>
                <button className={refundTo === 'account' ? 'on' : ''} onClick={() => setRefundTo('account')}>🏦 تحويل بنكي / محفظة</button>
                <button className={refundTo === 'credit' ? 'on' : ''} onClick={() => setRefundTo('credit')}>📒 رصيد بحسابه</button>
              </div>
              {refundTo === 'account' && (
                <div className="row2" style={{ marginTop: 10 }}>
                  <select value={refundAcc || accounts[0]?.id || ''} onChange={(e) => setRefundAcc(e.target.value)}
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', padding: 10, borderRadius: 10 }}>
                    {accounts.map((a) => <option key={a.id} value={a.id}>🏦 من {a.name}</option>)}
                  </select>
                  <input placeholder="حوّلنا لمين؟ (اختياري)" value={refundPayer} onChange={(e) => setRefundPayer(e.target.value)}
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', padding: 10, borderRadius: 10 }} />
                </div>
              )}
            </div>
          )}

          <div className="btn-row">
            <button className="btn green" disabled={busy} onClick={submit}>
              ✅ {total >= 0 ? (remaining > 0.001 ? `حفظ (دين ${remaining} ₪)` : 'حفظ الفاتورة') : 'حفظ المرتجع'}
            </button>
            <button className="btn ghost" style={{ width: 'auto' }} onClick={() => confirm('تفريغ الفاتورة؟') && cart.clear()}>🗑️</button>
          </div>
          <div className="muted center" style={{ fontSize: '0.8rem' }}>البائع: {user.name}</div>
        </>
      )}
    </>
  )
}

function Done({ sale, onNew }: { sale: Sale; onNew: () => void }) {
  const accounts = useLiveQuery(() => db().accounts.toArray(), []) || []
  const accName = (id: string) => accounts.find((a) => a.id === id)?.name || id
  return (
    <div className="card center">
      <div style={{ fontSize: '3rem' }}>✅</div>
      <h2>تم حفظ الفاتورة {sale.no}</h2>
      <p className="muted" style={{ margin: '6px 0 14px' }}>
        {sale.kind === 'sale' ? 'بيع' : sale.kind === 'return' ? 'مرتجع' : 'تبديل'} · {sale.lines.reduce((s, l) => s + Math.abs(l.qty), 0)} قطعة · الصافي {sale.total} ₪
      </p>
      {sale.payments.map((p, i) => <div key={i} className="toggle-row"><span>{accName(p.accountId)}</span><b>{p.amount} ₪</b></div>)}
      {sale.debt > 0 && <div className="toggle-row"><span>دين على {sale.customerName}</span><b className="neg">{sale.debt} ₪</b></div>}
      {sale.debt < 0 && <div className="toggle-row"><span>رصيد لـ{sale.customerName}</span><b className="pos">{-sale.debt} ₪</b></div>}
      <button className="btn" style={{ marginTop: 16 }} onClick={onNew}>🛒 فاتورة جديدة</button>
    </div>
  )
}
