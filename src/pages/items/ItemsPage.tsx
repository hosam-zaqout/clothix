import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db'
import { loadStock, productQty, categoryPath, categoryAndChildren, findByCode } from '../../db/inventory'
import type { Product } from '../../db/types'
import { useSession, isManager } from '../../store/session'
import { ScanInput } from '../../ui/Scanner'
import { toast } from '../../ui/toast'
import ProductSheet from './ProductSheet'
import CategoriesPanel from './CategoriesPanel'
import TransferPanel from './TransferPanel'
import CountPanel from './CountPanel'

type Tab = 'list' | 'transfer' | 'count' | 'cats'

export default function ItemsPage() {
  const user = useSession((s) => s.user)
  const mgr = isManager(user)
  const [tab, setTab] = useState<Tab>('list')
  const tabs: [Tab, string][] = [['list', '👕 الأصناف'], ['transfer', '🔁 تحويل'], ...(mgr ? ([['count', '📝 جرد'], ['cats', '🗂️ التصنيفات']] as [Tab, string][]) : [])]
  return (
    <>
      <div className="page-title"><h1>👕 الأصناف والمخزون</h1></div>
      <div className="tabbar">
        {tabs.map(([id, l]) => (
          <button key={id} className={'tabbar-item' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>{l}</button>
        ))}
      </div>
      {tab === 'list' && <ProductList />}
      {tab === 'transfer' && <TransferPanel />}
      {tab === 'count' && <CountPanel />}
      {tab === 'cats' && <CategoriesPanel />}
    </>
  )
}

function ProductList() {
  const user = useSession((s) => s.user)
  const mgr = isManager(user)
  const products = useLiveQuery(() => db().products.toArray(), []) || []
  const variants = useLiveQuery(() => db().variants.toArray(), []) || []
  const cats = useLiveQuery(() => db().categories.toArray(), []) || []
  const locs = useLiveQuery(() => db().locations.toArray(), []) || []
  const stock = useLiveQuery(() => loadStock(), []) || new Map()
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [loc, setLoc] = useState('')
  const [onlyLow, setOnlyLow] = useState(false)
  const [open, setOpen] = useState<{ product: Product | null; variantId?: string } | null>(null)

  const liveCats = cats.filter((c) => !c.deleted)
  const liveLocs = locs.filter((l) => !l.deleted && l.active).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const byProduct = useMemo(() => {
    const m = new Map<string, typeof variants>()
    for (const v of variants) if (!v.deleted) (m.get(v.productId) || m.set(v.productId, []).get(v.productId)!).push(v)
    return m
  }, [variants])

  const catSet = cat ? categoryAndChildren(liveCats, cat) : null
  const term = q.trim().toLowerCase()
  const list = products
    .filter((p) => !p.deleted)
    .filter((p) => !catSet || (p.categoryId && catSet.has(p.categoryId)))
    .filter((p) => {
      if (!term) return true
      if (p.name.toLowerCase().includes(term) || p.code.toLowerCase().includes(term)) return true
      return (byProduct.get(p.id) || []).some((v) => v.barcode === q.trim())
    })
    .map((p) => {
      const vs = byProduct.get(p.id) || []
      const qty = productQty(stock, vs, loc || undefined)
      const total = productQty(stock, vs)
      return { p, qty, low: p.lowStock !== undefined && p.lowStock > 0 && total <= p.lowStock }
    })
    .filter((r) => !onlyLow || r.low)
    .sort((a, b) => a.p.code.localeCompare(b.p.code, 'ar', { numeric: true }))

  async function onScan(code: string) {
    const r = await findByCode(code)
    if (!r?.product) {
      if (mgr && confirm(`الكود "${code}" غير موجود. إضافة صنف جديد بهذا الرمز؟`)) setOpen({ product: { code } as Product })
      else if (!mgr) toast.err('الكود غير موجود')
      return
    }
    setQ('')
    setOpen({ product: r.product, variantId: r.variant?.id })
  }

  const totalPieces = list.reduce((s, r) => s + r.qty, 0)

  return (
    <>
      <ScanInput value={q} onChange={setQ} onCode={onScan} />
      <div className="row2">
        <div className="field" style={{ marginBottom: 8 }}>
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">كل التصنيفات</option>
            {liveCats.map((c) => ({ c, path: categoryPath(liveCats, c.id) })).sort((a, b) => a.path.localeCompare(b.path, 'ar')).map(({ c, path }) => (
              <option key={c.id} value={c.id}>{path}</option>
            ))}
          </select>
        </div>
        <div className="field" style={{ marginBottom: 8 }}>
          <select value={loc} onChange={(e) => setLoc(e.target.value)}>
            <option value="">كل المواقع</option>
            {liveLocs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8 }}>
        <label className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} /> ⚠️ الناقص فقط
        </label>
        <span className="muted">{list.length} صنف · {totalPieces} قطعة</span>
        {mgr && <button className="btn inline sm" onClick={() => setOpen({ product: null })}>➕ صنف جديد</button>}
      </div>
      {list.length === 0 && <div className="empty">{products.length ? 'لا نتائج' : 'لا يوجد أصناف بعد — ابدأ بإضافة التصنيفات ثم الأصناف'}</div>}
      {list.map(({ p, qty, low }) => (
        <div key={p.id} className="cust" onClick={() => setOpen({ product: p })} style={{ opacity: p.active ? 1 : 0.5 }}>
          <div style={{ minWidth: 0 }}>
            <div className="name">{p.name} <span className="muted" style={{ fontSize: '0.8rem' }}>#{p.code}</span></div>
            <div className="meta">{categoryPath(liveCats, p.categoryId) || 'بدون تصنيف'}</div>
          </div>
          <div className="bal">
            {p.price} ₪
            <small className={low ? 'low' : ''}>{low ? '⚠️ ' : ''}{qty} قطعة</small>
          </div>
        </div>
      ))}
      {open && <ProductSheet product={open.product} focusVariant={open.variantId} onClose={() => setOpen(null)} />}
    </>
  )
}
