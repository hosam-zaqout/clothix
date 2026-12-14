import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, todayId, round2 } from '../../db/db'
import { loadStock, categoryPath } from '../../db/inventory'
import { accountBalances, customerBalances } from '../../db/sales'
import { supplierBalances } from '../../db/suppliers'

const dayStart = (d: string) => new Date(d + 'T00:00:00').getTime()
const ago = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return todayId(d) }

type Tab = 'sum' | 'items' | 'staff' | 'stock' | 'days'

export default function ReportsPage() {
  const [from, setFrom] = useState(todayId().slice(0, 8) + '01')
  const [to, setTo] = useState(todayId())
  const [loc, setLoc] = useState('')
  const [tab, setTab] = useState<Tab>('sum')
  const locs = (useLiveQuery(() => db().locations.toArray(), []) || []).filter((l) => !l.deleted)

  const data = useLiveQuery(async () => {
    const a = dayStart(from), b = dayStart(to) + 86400000
    const [sales, expenses, att, wtx, products, cats, users, accounts] = await Promise.all([
      db().sales.where('createdAt').between(a, b).toArray(),
      db().expenses.where('day').between(from, to, true, true).toArray(),
      db().attendance.where('day').between(from, to, true, true).toArray(),
      db().workerTx.where('createdAt').between(a, b).toArray(),
      db().products.toArray(), db().categories.toArray(), db().users.toArray(), db().accounts.toArray()
    ])
    return { sales: sales.filter((s) => !s.deleted && !s.voided && (!loc || s.locationId === loc)), voided: sales.filter((s) => s.voided).length, expenses: expenses.filter((e) => !e.deleted), att: att.filter((x) => !x.deleted), wtx: wtx.filter((x) => !x.deleted), products, cats, users, accounts }
  }, [from, to, loc])

  return (
    <>
      <div className="page-title"><h1>📊 التقارير</h1><button className="btn inline ghost" onClick={() => window.print()}>🖨️</button></div>
      <div className="row2">
        <div className="field" style={{ marginBottom: 6 }}><label>من</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field" style={{ marginBottom: 6 }}><label>إلى</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <div className="tags" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        <button className="chip" onClick={() => { setFrom(todayId()); setTo(todayId()) }}>اليوم</button>
        <button className="chip" onClick={() => { setFrom(ago(1)); setTo(ago(1)) }}>أمس</button>
        <button className="chip" onClick={() => { setFrom(ago(6)); setTo(todayId()) }}>آخر 7 أيام</button>
        <button className="chip" onClick={() => { setFrom(todayId().slice(0, 8) + '01'); setTo(todayId()) }}>هالشهر</button>
        <select value={loc} onChange={(e) => setLoc(e.target.value)} style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 10, padding: '4px 8px' }}>
          <option value="">كل المواقع</option>
          {locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </div>
      <div className="seg" style={{ marginBottom: 12 }}>
        {([['sum', 'الملخص'], ['days', 'الأيام'], ['items', 'الأصناف'], ['staff', 'الموظفين'], ['stock', 'المخزون والديون']] as [Tab, string][]).map(([k, t]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>
      {!data ? <div className="empty">...</div> : tab === 'sum' ? <Summary d={data} /> : tab === 'days' ? <Days d={data} /> : tab === 'items' ? <Items d={data} /> : tab === 'staff' ? <Staff d={data} /> : <StockDebts />}
    </>
  )
}

type D = NonNullable<ReturnType<typeof useData>>
function useData() { return null as any as { sales: import('../../db/types').Sale[]; voided: number; expenses: import('../../db/types').Expense[]; att: import('../../db/types').Attendance[]; wtx: import('../../db/types').WorkerTx[]; products: import('../../db/types').Product[]; cats: import('../../db/types').Category[]; users: import('../../db/types').User[]; accounts: import('../../db/types').Account[] } }

function calc(sales: D['sales']) {
  let gross = 0, returns = 0, discount = 0, cost = 0, pcs = 0, retPcs = 0, debt = 0
  for (const s of sales) {
    const disc = s.subtotal > 0 ? s.discount : 0
    discount += disc
    debt += s.debt
    for (const l of s.lines) {
      if (l.qty > 0) { gross += l.qty * l.price; pcs += l.qty } else { returns -= l.qty * l.price; retPcs -= l.qty }
      cost += l.qty * l.cost
    }
  }
  const net = round2(gross - returns - discount)
  return { gross: round2(gross), returns: round2(returns), discount: round2(discount), net, cost: round2(cost), profit: round2(net - cost), pcs, retPcs, debt: round2(debt) }
}

const Kpi = ({ l, v, c }: { l: string; v: string | number; c?: string }) => <div className="kpi"><div className="kpi-label">{l}</div><div className={'kpi-value ' + (c || '')}>{v}</div></div>

function Summary({ d }: { d: D }) {
  const r = calc(d.sales)
  const exp = round2(d.expenses.reduce((s, e) => s + e.amount, 0))
  const wages = round2(d.att.reduce((s, a) => s + a.wage, 0) + d.wtx.filter((t) => t.kind === 'bonus').reduce((s, t) => s + t.amount, 0) + d.wtx.filter((t) => t.kind === 'deduct').reduce((s, t) => s + t.amount, 0))
  const net = round2(r.profit - exp - wages)
  const pay = new Map<string, number>()
  for (const s of d.sales) for (const p of s.payments) pay.set(p.accountId, round2((pay.get(p.accountId) || 0) + p.amount))
  const byCat = new Map<string, number>()
  for (const e of d.expenses) byCat.set(e.categoryId, round2((byCat.get(e.categoryId) || 0) + e.amount))
  return (
    <>
      <div className="card accent center" style={{ marginBottom: 12 }}>
        <div>صافي الربح للفترة</div>
        <div style={{ fontSize: '2rem', fontWeight: 900 }}>{net} ₪</div>
        <div style={{ fontSize: '0.85rem', opacity: 0.85 }}>ربح البيع {r.profit} − مصروفات {exp} − رواتب {wages}</div>
      </div>
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        <Kpi l="صافي المبيعات" v={r.net + ' ₪'} />
        <Kpi l="عدد الفواتير" v={d.sales.length} />
        <Kpi l="قطع مباعة" v={r.pcs} />
        <Kpi l="متوسط الفاتورة" v={d.sales.length ? round2(r.net / d.sales.length) + ' ₪' : '—'} />
        <Kpi l="مرتجعات" v={`${r.returns} ₪ (${r.retPcs})`} c="neg" />
        <Kpi l="خصومات" v={r.discount + ' ₪'} />
        <Kpi l="تكلفة المباع" v={r.cost + ' ₪'} />
        <Kpi l="ربح البيع" v={r.profit + ' ₪'} c="pos" />
        <Kpi l="نسبة الربح" v={r.net ? Math.round((r.profit / r.net) * 100) + '%' : '—'} />
        <Kpi l="بيع بالدين" v={r.debt + ' ₪'} c={r.debt > 0 ? 'neg' : ''} />
        <Kpi l="فواتير ملغاة" v={d.voided} />
      </div>
      <h3 style={{ marginBottom: 8 }}>💵 التحصيل حسب الحساب</h3>
      {[...pay].map(([id, v]) => <div key={id} className="toggle-row"><span>{d.accounts.find((a) => a.id === id)?.name || id}</span><b>{v} ₪</b></div>)}
      {pay.size === 0 && <div className="muted">—</div>}
      <h3 style={{ margin: '14px 0 8px' }}>💸 المصروفات حسب النوع</h3>
      <ExpCats byCat={byCat} />
    </>
  )
}

function ExpCats({ byCat }: { byCat: Map<string, number> }) {
  const cats = useLiveQuery(() => db().expenseCats.toArray(), []) || []
  if (!byCat.size) return <div className="muted">—</div>
  return <>{[...byCat].sort((a, b) => b[1] - a[1]).map(([id, v]) => <div key={id} className="toggle-row"><span>{cats.find((c) => c.id === id)?.name || id}</span><b>{v} ₪</b></div>)}</>
}

function Days({ d }: { d: D }) {
  const m = new Map<string, D['sales']>()
  for (const s of d.sales) { const k = todayId(new Date(s.createdAt)); m.set(k, [...(m.get(k) || []), s]) }
  const exp = new Map<string, number>()
  for (const e of d.expenses) exp.set(e.day, round2((exp.get(e.day) || 0) + e.amount))
  const days = [...new Set([...m.keys(), ...exp.keys()])].sort().reverse()
  const max = Math.max(1, ...days.map((k) => calc(m.get(k) || []).net))
  return (
    <table className="qty-grid">
      <thead><tr><th>اليوم</th><th>فواتير</th><th>المبيعات</th><th>الربح</th><th>مصروف</th></tr></thead>
      <tbody>
        {days.map((k) => {
          const r = calc(m.get(k) || [])
          return (
            <tr key={k}>
              <td style={{ textAlign: 'right' }}>{new Date(k + 'T12:00:00').toLocaleDateString('ar', { weekday: 'short', day: 'numeric', month: 'numeric' })}
                <div style={{ height: 4, background: 'var(--accent)', borderRadius: 2, width: `${Math.max(0, (r.net / max) * 100)}%`, marginTop: 3 }} /></td>
              <td>{(m.get(k) || []).length}</td><td>{r.net}</td><td className="pos">{r.profit}</td><td className="neg">{exp.get(k) || 0}</td>
            </tr>
          )
        })}
        {days.length === 0 && <tr><td colSpan={5}>لا يوجد</td></tr>}
      </tbody>
    </table>
  )
}

function Items({ d }: { d: D }) {
  const [by, setBy] = useState<'item' | 'cat'>('item')
  const m = new Map<string, { name: string; qty: number; rev: number; profit: number }>()
  for (const s of d.sales) {
    const disc = s.subtotal > 0 ? s.discount / s.subtotal : 0
    for (const l of s.lines) {
      const p = d.products.find((x) => x.id === l.productId)
      const key = by === 'item' ? l.productId : p?.categoryId || '-'
      const name = by === 'item' ? `${l.name} #${l.code}` : categoryPath(d.cats, p?.categoryId) || 'بدون تصنيف'
      const r = m.get(key) || { name, qty: 0, rev: 0, profit: 0 }
      r.qty += l.qty
      r.rev += l.qty * l.price * (1 - disc)
      r.profit += l.qty * (l.price * (1 - disc) - l.cost)
      m.set(key, r)
    }
  }
  const rows = [...m.values()].sort((a, b) => b.qty - a.qty)
  return (
    <>
      <div className="seg" style={{ marginBottom: 10 }}>
        <button className={by === 'item' ? 'on' : ''} onClick={() => setBy('item')}>حسب الموديل</button>
        <button className={by === 'cat' ? 'on' : ''} onClick={() => setBy('cat')}>حسب التصنيف</button>
      </div>
      <table className="qty-grid">
        <thead><tr><th>#</th><th>الصنف</th><th>قطع</th><th>مبيعات</th><th>ربح</th></tr></thead>
        <tbody>
          {rows.map((r, i) => <tr key={i}><td>{i + 1}</td><td style={{ textAlign: 'right' }}>{r.name}</td><td>{r.qty}</td><td>{round2(r.rev)}</td><td className="pos">{round2(r.profit)}</td></tr>)}
          {rows.length === 0 && <tr><td colSpan={5}>لا يوجد</td></tr>}
        </tbody>
      </table>
    </>
  )
}

function Staff({ d }: { d: D }) {
  const m = new Map<string, D['sales']>()
  for (const s of d.sales) m.set(s.createdBy, [...(m.get(s.createdBy) || []), s])
  return (
    <table className="qty-grid">
      <thead><tr><th>الموظف</th><th>فواتير</th><th>قطع</th><th>المبيعات</th><th>⚠️ أسعار</th><th>مرتجع</th></tr></thead>
      <tbody>
        {[...m].map(([uid, ss]) => {
          const r = calc(ss)
          return (
            <tr key={uid}>
              <td style={{ textAlign: 'right' }}>{d.users.find((u) => u.id === uid)?.name || (uid === 'dev' ? 'المطوّر' : uid)}</td>
              <td>{ss.length}</td><td>{r.pcs}</td><td>{r.net}</td>
              <td className={ss.some((s) => s.flags?.length) ? 'neg' : ''}>{ss.filter((s) => s.flags?.length).length}</td>
              <td>{r.retPcs}</td>
            </tr>
          )
        })}
        {m.size === 0 && <tr><td colSpan={6}>لا يوجد</td></tr>}
      </tbody>
    </table>
  )
}

function StockDebts() {
  const d = useLiveQuery(async () => {
    const [stock, products, variants, locs, cust, sup, acc] = await Promise.all([loadStock(), db().products.toArray(), db().variants.toArray(), db().locations.toArray(), customerBalances(), supplierBalances(), accountBalances()])
    const vp = new Map(variants.map((v) => [v.id, v.productId]))
    const pm = new Map(products.map((p) => [p.id, p]))
    const perLoc = new Map<string, { pcs: number; cost: number; price: number }>()
    const prodQty = new Map<string, number>()
    for (const [vid, lm] of stock) {
      const p = pm.get(vp.get(vid) || '')
      if (!p || p.deleted) continue
      for (const [lid, q] of lm) {
        const r = perLoc.get(lid) || { pcs: 0, cost: 0, price: 0 }
        r.pcs += q; r.cost += q * (p.cost || 0); r.price += q * p.price
        perLoc.set(lid, r)
        prodQty.set(p.id, (prodQty.get(p.id) || 0) + q)
      }
    }
    const low = products.filter((p) => !p.deleted && p.active && (prodQty.get(p.id) || 0) <= (p.lowStock ?? 2)).map((p) => ({ p, q: prodQty.get(p.id) || 0 })).sort((a, b) => a.q - b.q)
    const sum = (m: Map<string, number>, pos: boolean) => round2([...m.values()].filter((v) => (pos ? v > 0 : v < 0)).reduce((s, v) => s + Math.abs(v), 0))
    return { perLoc, locs, low, custDebt: sum(cust, true), custCredit: sum(cust, false), supDebt: sum(sup, true), cash: round2([...acc.values()].reduce((s, v) => s + v, 0)) }
  }, [])
  if (!d) return <div className="empty">...</div>
  const tot = [...d.perLoc.values()].reduce((a, r) => ({ pcs: a.pcs + r.pcs, cost: a.cost + r.cost, price: a.price + r.price }), { pcs: 0, cost: 0, price: 0 })
  return (
    <>
      <h3 style={{ marginBottom: 8 }}>📦 قيمة المخزون الآن</h3>
      <table className="qty-grid" style={{ marginBottom: 14 }}>
        <thead><tr><th>الموقع</th><th>قطع</th><th>بالتكلفة</th><th>بسعر البيع</th></tr></thead>
        <tbody>
          {[...d.perLoc].map(([lid, r]) => <tr key={lid}><td style={{ textAlign: 'right' }}>{d.locs.find((l) => l.id === lid)?.name || lid}</td><td>{r.pcs}</td><td>{round2(r.cost)}</td><td>{round2(r.price)}</td></tr>)}
          <tr><td style={{ textAlign: 'right' }}><b>المجموع</b></td><td><b>{tot.pcs}</b></td><td><b>{round2(tot.cost)}</b></td><td><b>{round2(tot.price)}</b></td></tr>
        </tbody>
      </table>
      <h3 style={{ marginBottom: 8 }}>💼 الوضع المالي الآن</h3>
      <div className="kpi-grid" style={{ marginBottom: 14 }}>
        <Kpi l="المال بالحسابات" v={d.cash + ' ₪'} />
        <Kpi l="ديون على الزبائن" v={d.custDebt + ' ₪'} c="pos" />
        <Kpi l="أرصدة للزبائن" v={d.custCredit + ' ₪'} c="neg" />
        <Kpi l="علينا للتجار" v={d.supDebt + ' ₪'} c="neg" />
        <Kpi l="رأس المال التقريبي" v={round2(d.cash + tot.cost + d.custDebt - d.custCredit - d.supDebt) + ' ₪'} />
      </div>
      <h3 style={{ marginBottom: 8 }}>⚠️ أصناف قاربت تخلص</h3>
      {d.low.length === 0 && <div className="muted">لا يوجد</div>}
      {d.low.slice(0, 50).map(({ p, q }) => <div key={p.id} className="toggle-row"><span>{p.name} <span className="muted">#{p.code}</span></span><b className={q <= 0 ? 'neg' : ''}>{q}</b></div>)}
    </>
  )
}
