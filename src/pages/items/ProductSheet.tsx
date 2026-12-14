import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveMany, uid, getSetting, setSetting, type SyncTable } from '../../db/db'
import { loadStock, qtyOf, categoryPath, variantLabel, addMoves } from '../../db/inventory'
import type { Base, Product, Variant, MoveKind } from '../../db/types'
import { useSession, isManager } from '../../store/session'
import { logActivity } from '../../db/activity'
import { Sheet } from '../../ui/Sheet'
import { CameraScanner } from '../../ui/Scanner'
import { toast } from '../../ui/toast'

const DEF_SIZES = ['S', 'M', 'L', 'XL', 'XXL', '3XL', '28', '29', '30', '31', '32', '33', '34', '36', '38', '40']
const DEF_COLORS = ['أسود', 'أبيض', 'كحلي', 'أزرق', 'سماوي', 'رمادي', 'بيج', 'بني', 'زيتي', 'أخضر', 'أحمر', 'خمري']

const KIND_TXT: Record<string, string> = {
  opening: 'إدخال', adjust: 'تصحيح', count: 'جرد', transfer: 'تحويل', sale: 'بيع', return: 'مرتجع',
  purchase: 'شراء', supplier_return: 'مرتجع للتاجر', damage: 'تالف'
}

export default function ProductSheet({ product, focusVariant, onClose }: { product: Product | null; focusVariant?: string; onClose: () => void }) {
  const user = useSession((s) => s.user)
  const mgr = isManager(user)
  const isNew = !product?.id
  const [mode, setMode] = useState<'view' | 'edit' | 'stock'>(isNew ? 'edit' : 'view')
  const [current, setCurrent] = useState<Product | null>(product?.id ? product : null)

  const live = useLiveQuery(() => (current ? db().products.get(current.id) : undefined), [current?.id])
  const p = live || current
  const title = isNew && !current ? 'صنف جديد' : `${p?.name} #${p?.code}`

  return (
    <Sheet title={title} onClose={onClose}>
      {p && mode !== 'edit' && (
        <div className="seg" style={{ marginBottom: 14 }}>
          <button className={mode === 'view' ? 'on' : ''} onClick={() => setMode('view')}>📦 المخزون</button>
          {mgr && <button className={mode === 'stock' ? 'on' : ''} onClick={() => setMode('stock')}>➕ إدخال كمية</button>}
          {mgr && <button onClick={() => setMode('edit')}>✏️ تعديل</button>}
        </div>
      )}
      {mode === 'edit' && (
        <EditForm
          product={p || product}
          onSaved={(np, fresh) => { setCurrent(np); setMode(fresh ? 'stock' : 'view') }}
          onCancel={() => (p ? setMode('view') : onClose())}
        />
      )}
      {p && mode === 'view' && <StockView product={p} focusVariant={focusVariant} mgr={mgr} />}
      {p && mode === 'stock' && <StockEntry product={p} onDone={() => setMode('view')} />}
    </Sheet>
  )
}

// ===== عرض المخزون حسب الموقع =====
function StockView({ product: p, focusVariant, mgr }: { product: Product; focusVariant?: string; mgr: boolean }) {
  const cats = useLiveQuery(() => db().categories.toArray(), []) || []
  const variants = (useLiveQuery(() => db().variants.where('productId').equals(p.id).toArray(), [p.id]) || []).filter((v) => !v.deleted)
  const locs = (useLiveQuery(() => db().locations.toArray(), []) || []).filter((l) => !l.deleted && l.active).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const stock = useLiveQuery(() => loadStock(), []) || new Map()
  const moves = useLiveQuery(() => db().stockMoves.where('productId').equals(p.id).reverse().sortBy('createdAt'), [p.id]) || []
  const users = useLiveQuery(() => db().users.toArray(), []) || []
  const locName = (id: string) => locs.find((l) => l.id === id)?.name || '—'
  const total = variants.reduce((s, v) => s + qtyOf(stock, v.id), 0)

  return (
    <>
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        <div className="kpi"><div className="kpi-label">سعر البيع</div><div className="kpi-value">{p.price} ₪</div></div>
        <div className="kpi"><div className="kpi-label">أقل سعر</div><div className="kpi-value">{p.minPrice || '—'} ₪</div></div>
        {mgr && <div className="kpi"><div className="kpi-label">سعر الشراء</div><div className="kpi-value">{p.cost} ₪</div></div>}
        <div className="kpi"><div className="kpi-label">الكمية الكلية</div><div className={'kpi-value' + (p.lowStock && total <= p.lowStock ? ' low' : '')}>{total}</div></div>
      </div>
      <div className="muted" style={{ marginBottom: 10 }}>{categoryPath(cats.filter((c) => !c.deleted), p.categoryId) || 'بدون تصنيف'}{p.notes ? ' · ' + p.notes : ''}</div>
      <div className="scroll-x">
        <table className="qty-grid">
          <thead>
            <tr><th>المقاس / اللون</th>{locs.map((l) => <th key={l.id}>{l.name}</th>)}<th>المجموع</th></tr>
          </thead>
          <tbody>
            {variants.sort((a, b) => a.size.localeCompare(b.size, 'ar', { numeric: true }) || a.color.localeCompare(b.color, 'ar')).map((v) => {
              const t = qtyOf(stock, v.id)
              return (
                <tr key={v.id} style={v.id === focusVariant ? { outline: '2px solid var(--accent)' } : undefined}>
                  <td style={{ textAlign: 'right' }}>{variantLabel(v)}{v.barcode && <div className="muted" style={{ fontSize: '0.7rem', direction: 'ltr' }}>{v.barcode}</div>}</td>
                  {locs.map((l) => {
                    const q = qtyOf(stock, v.id, l.id)
                    return <td key={l.id} className={q < 0 ? 'neg' : q === 0 ? 'zero' : ''}>{q}</td>
                  })}
                  <td><b>{t}</b></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {mgr && moves.length > 0 && (
        <>
          <h3 style={{ margin: '16px 0 8px' }}>آخر الحركات</h3>
          {moves.filter((m) => !m.deleted).slice(0, 25).map((m) => {
            const v = variants.find((x) => x.id === m.variantId)
            return (
              <div key={m.id} className="tx">
                <div className="tx-top">
                  <span className="tx-title">{KIND_TXT[m.kind] || m.kind} · {locName(m.locationId)}</span>
                  <b className={m.qty > 0 ? 'pos' : 'neg'}>{m.qty > 0 ? '+' : ''}{m.qty}</b>
                </div>
                <div className="tx-body">
                  {v ? variantLabel(v) : ''} · {users.find((u) => u.id === m.createdBy)?.name || (m.createdBy === 'dev' ? 'المطوّر' : '')} · {new Date(m.createdAt).toLocaleString('ar')}
                  {m.note ? ' · ' + m.note : ''}
                </div>
              </div>
            )
          })}
        </>
      )}
    </>
  )
}

// ===== إدخال/تصحيح كمية بموقع =====
function StockEntry({ product: p, onDone }: { product: Product; onDone: () => void }) {
  const variants = (useLiveQuery(() => db().variants.where('productId').equals(p.id).toArray(), [p.id]) || [])
    .filter((v) => !v.deleted)
    .sort((a, b) => a.size.localeCompare(b.size, 'ar', { numeric: true }) || a.color.localeCompare(b.color, 'ar'))
  const locs = (useLiveQuery(() => db().locations.toArray(), []) || []).filter((l) => !l.deleted && l.active).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const stock = useLiveQuery(() => loadStock(), []) || new Map()
  const [loc, setLoc] = useState('')
  const [kind, setKind] = useState<MoveKind>('opening')
  const [vals, setVals] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const locId = loc || locs[0]?.id || ''

  async function submit() {
    const lines = variants.map((v) => ({ variantId: v.id, productId: p.id, qty: Number(vals[v.id] || 0) })).filter((l) => l.qty)
    if (!lines.length) return toast.err('أدخل كمية لمقاس واحد على الأقل')
    if (kind === 'opening' && lines.some((l) => l.qty < 0)) return toast.err('للإنقاص استعمل «تصحيح»')
    await addMoves(lines, locId, kind, note || undefined)
    const total = lines.reduce((s, l) => s + l.qty, 0)
    const ln = locs.find((l) => l.id === locId)?.name
    await logActivity('stock.' + kind, `${kind === 'opening' ? 'إدخال' : 'تصحيح'} ${total > 0 ? '+' : ''}${total} قطعة من ${p.name} #${p.code} في ${ln}`, { flag: kind === 'adjust' })
    toast.ok('تم تسجيل الكميات')
    onDone()
  }

  return (
    <>
      <div className="row2">
        <div className="field">
          <label>الموقع</label>
          <select value={locId} onChange={(e) => setLoc(e.target.value)}>
            {locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>نوع الحركة</label>
          <select value={kind} onChange={(e) => setKind(e.target.value as MoveKind)}>
            <option value="opening">➕ إدخال بضاعة / رصيد أول</option>
            <option value="adjust">✏️ تصحيح (+ أو −)</option>
            <option value="damage">🗑️ تالف (−)</option>
          </select>
        </div>
      </div>
      <table className="qty-grid" style={{ marginBottom: 12 }}>
        <thead><tr><th>المقاس / اللون</th><th>الموجود</th><th>{kind === 'opening' ? 'الكمية المضافة' : 'الفرق'}</th></tr></thead>
        <tbody>
          {variants.map((v) => (
            <tr key={v.id}>
              <td style={{ textAlign: 'right' }}>{variantLabel(v)}</td>
              <td>{qtyOf(stock, v.id, locId)}</td>
              <td>
                <input inputMode="numeric" value={vals[v.id] || ''} placeholder="0"
                  onChange={(e) => setVals({ ...vals, [v.id]: kind === 'damage' ? '-' + e.target.value.replace(/[^\d]/g, '') : e.target.value.replace(/[^\d-]/g, '') })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="field"><label>ملاحظة (اختياري)</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="btn-row">
        <button className="btn" onClick={submit}>حفظ الكميات</button>
        <button className="btn ghost" onClick={onDone}>إلغاء</button>
      </div>
    </>
  )
}

// ===== إضافة/تعديل الموديل =====
function EditForm({ product, onSaved, onCancel }: { product: Partial<Product> | null; onSaved: (p: Product, fresh: boolean) => void; onCancel: () => void }) {
  const cats = (useLiveQuery(() => db().categories.toArray(), []) || []).filter((c) => !c.deleted)
  const existing = (useLiveQuery(() => (product?.id ? db().variants.where('productId').equals(product.id).toArray() : Promise.resolve([] as Variant[])), [product?.id]) || []).filter((v) => !v.deleted)
  const stock = useLiveQuery(() => loadStock(), []) || new Map()
  const [presets, setPresets] = useState<{ sizes: string[]; colors: string[] }>({ sizes: DEF_SIZES, colors: DEF_COLORS })

  const [f, setF] = useState({
    code: product?.code || '', name: product?.name || '', categoryId: product?.categoryId || '',
    price: product?.price?.toString() || '', minPrice: product?.minPrice?.toString() || '', cost: product?.cost?.toString() || '',
    lowStock: product?.lowStock?.toString() || '', notes: product?.notes || '', active: product?.active ?? true
  })
  const [sizes, setSizes] = useState<string[]>([])
  const [colors, setColors] = useState<string[]>([])
  const [barcodes, setBarcodes] = useState<Record<string, string>>({})
  const [loaded, setLoaded] = useState(false)
  const [scanFor, setScanFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void (async () => {
      setPresets({ sizes: await getSetting('sizePresets', DEF_SIZES), colors: await getSetting('colorPresets', DEF_COLORS) })
    })()
  }, [])

  // تحميل المقاسات والألوان الحالية مرة واحدة
  useEffect(() => {
    if (loaded || (product?.id && !existing.length)) return
    const s = [...new Set(existing.map((v) => v.size).filter(Boolean))]
    const c = [...new Set(existing.map((v) => v.color).filter(Boolean))]
    setSizes(s)
    setColors(c)
    const b: Record<string, string> = {}
    for (const v of existing) if (v.barcode) b[v.size + '|' + v.color] = v.barcode
    setBarcodes(b)
    setLoaded(true)
  }, [existing, loaded, product?.id])

  const combos = useMemo(() => {
    const ss = sizes.length ? sizes : ['']
    const cc = colors.length ? colors : ['']
    return ss.flatMap((s) => cc.map((c) => ({ size: s, color: c, key: s + '|' + c })))
  }, [sizes, colors])

  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })

  async function addPreset(kind: 'sizes' | 'colors') {
    const v = prompt(kind === 'sizes' ? 'مقاس جديد' : 'لون جديد')?.trim()
    if (!v) return
    const list = [...presets[kind]]
    if (!list.includes(v)) list.push(v)
    setPresets({ ...presets, [kind]: list })
    await setSetting(kind === 'sizes' ? 'sizePresets' : 'colorPresets', list)
    if (kind === 'sizes') setSizes((s) => [...s, v])
    else setColors((c) => [...c, v])
  }

  async function submit() {
    const code = f.code.trim()
    if (!code) return toast.err('أدخل رمز الصنف')
    if (!f.name.trim()) return toast.err('أدخل اسم الصنف')
    const price = Number(f.price)
    if (!(price > 0)) return toast.err('أدخل سعر البيع')
    const dup = (await db().products.where('code').equals(code).toArray()).find((x) => !x.deleted && x.id !== product?.id)
    if (dup) return toast.err(`الرمز ${code} مستخدم للصنف: ${dup.name}`)
    // الباركود لازم يكون فريد
    const allVars = (await db().variants.toArray()).filter((v) => !v.deleted)
    for (const c of combos) {
      const b = barcodes[c.key]?.trim()
      if (!b) continue
      const other = allVars.find((v) => v.barcode === b && !(v.productId === product?.id && v.size === c.size && v.color === c.color))
      if (other) return toast.err(`الباركود ${b} مستخدم لصنف آخر`)
      if (combos.filter((x) => barcodes[x.key]?.trim() === b).length > 1) return toast.err(`الباركود ${b} مكرر`)
    }
    setBusy(true)
    try {
      const now = Date.now()
      const id = product?.id || 'p_' + uid()
      const np: Product = {
        ...(product as Product),
        id, code, name: f.name.trim(), categoryId: f.categoryId || null,
        price, minPrice: Number(f.minPrice) || 0, cost: Number(f.cost) || 0,
        lowStock: f.lowStock ? Number(f.lowStock) : undefined, notes: f.notes.trim() || undefined, active: f.active,
        createdAt: product?.createdAt || now, updatedAt: product?.updatedAt || 0
      }
      const items: { tbl: SyncTable; row: Base }[] = [{ tbl: 'products', row: np }]
      const keep = new Set<string>()
      for (const c of combos) {
        const ex = existing.find((v) => v.size === c.size && v.color === c.color)
        const bc = barcodes[c.key]?.trim() || undefined
        if (ex) {
          keep.add(ex.id)
          if ((ex.barcode || undefined) !== bc) items.push({ tbl: 'variants', row: { ...ex, barcode: bc } as Variant })
        } else {
          items.push({ tbl: 'variants', row: { id: 'v_' + uid(), productId: id, size: c.size, color: c.color, barcode: bc, createdAt: now, updatedAt: 0 } as Variant })
        }
      }
      // متغيّرات اتشالت: تنحذف فقط لو ما عليها مخزون
      const blocked: string[] = []
      for (const v of existing) {
        if (keep.has(v.id)) continue
        if (qtyOf(stock, v.id) !== 0) blocked.push(variantLabel(v))
        else items.push({ tbl: 'variants', row: { ...v, deleted: true } })
      }
      if (blocked.length) {
        setBusy(false)
        return toast.err('ما بنقدر نشيل مقاسات عليها مخزون: ' + blocked.join('، '))
      }
      await saveMany(items)
      await logActivity(product?.id ? 'product.edit' : 'product.add', `${product?.id ? 'تعديل' : 'إضافة'} صنف: ${np.name} #${code} (${combos.length} مقاس/لون)`)
      toast.ok('تم الحفظ')
      onSaved(np, !product?.id)
    } finally {
      setBusy(false)
    }
  }

  async function removeProduct() {
    if (!product?.id) return
    const total = existing.reduce((s, v) => s + qtyOf(stock, v.id), 0)
    if (total !== 0) return toast.err('الصنف عليه مخزون — صفّره أو أوقفه بدل الحذف')
    if (!confirm('حذف الصنف نهائياً من القائمة؟')) return
    await saveMany([{ tbl: 'products', row: { ...(product as Product), deleted: true } }, ...existing.map((v) => ({ tbl: 'variants' as SyncTable, row: { ...v, deleted: true } }))])
    await logActivity('product.delete', `حذف صنف: ${product.name} #${product.code}`, { flag: true })
    onCancel()
  }

  const catOptions = cats.map((c) => ({ c, path: categoryPath(cats, c.id) })).sort((a, b) => a.path.localeCompare(b.path, 'ar'))

  return (
    <>
      <div className="row2">
        <div className="field"><label>الرمز *</label><input dir="ltr" value={f.code} onChange={up('code')} placeholder="مثلاً P-101" /></div>
        <div className="field"><label>الاسم *</label><input value={f.name} onChange={up('name')} placeholder="بنطلون كابوي سليم" /></div>
      </div>
      <div className="field">
        <label>التصنيف</label>
        <select value={f.categoryId} onChange={up('categoryId')}>
          <option value="">— بدون —</option>
          {catOptions.map(({ c, path }) => <option key={c.id} value={c.id}>{path}</option>)}
        </select>
      </div>
      <div className="row2">
        <div className="field"><label>سعر البيع ₪ *</label><input inputMode="decimal" value={f.price} onChange={up('price')} /></div>
        <div className="field"><label>أقل سعر بيع ₪</label><input inputMode="decimal" value={f.minPrice} onChange={up('minPrice')} /></div>
      </div>
      <div className="row2">
        <div className="field"><label>سعر الشراء ₪ (للمدير)</label><input inputMode="decimal" value={f.cost} onChange={up('cost')} /></div>
        <div className="field"><label>تنبيه إذا الكمية ≤</label><input inputMode="numeric" value={f.lowStock} onChange={up('lowStock')} /></div>
      </div>

      <div className="field">
        <label>المقاسات <button className="chip" style={{ padding: '2px 8px' }} onClick={() => addPreset('sizes')}>+ مقاس</button></label>
        <div className="tags">
          {[...new Set([...presets.sizes, ...sizes])].map((s) => (
            <span key={s} className={'tag pick' + (sizes.includes(s) ? ' on' : '')} onClick={() => setSizes(sizes.includes(s) ? sizes.filter((x) => x !== s) : [...sizes, s])}>{s}</span>
          ))}
        </div>
      </div>
      <div className="field">
        <label>الألوان <button className="chip" style={{ padding: '2px 8px' }} onClick={() => addPreset('colors')}>+ لون</button></label>
        <div className="tags">
          {[...new Set([...presets.colors, ...colors])].map((c) => (
            <span key={c} className={'tag pick' + (colors.includes(c) ? ' on' : '')} onClick={() => setColors(colors.includes(c) ? colors.filter((x) => x !== c) : [...colors, c])}>{c}</span>
          ))}
        </div>
      </div>

      <div className="field">
        <label>الباركود لكل مقاس/لون (اختياري — امسح أو اكتب)</label>
        {combos.map((c) => (
          <div key={c.key} className="line">
            <div className="grow">{variantLabel(c)}</div>
            <input dir="ltr" style={{ width: 160, background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text)', padding: 8, borderRadius: 8 }}
              value={barcodes[c.key] || ''} onChange={(e) => setBarcodes({ ...barcodes, [c.key]: e.target.value })} />
            <button className="chip" onClick={() => setScanFor(c.key)}>📷</button>
          </div>
        ))}
      </div>
      <div className="field"><label>ملاحظات</label><input value={f.notes} onChange={up('notes')} /></div>
      {product?.id && (
        <div className="field toggle-row">
          <label style={{ margin: 0 }}>الصنف فعّال</label>
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} style={{ width: 22, height: 22 }} />
        </div>
      )}
      <div className="btn-row">
        <button className="btn" disabled={busy} onClick={submit}>{product?.id ? 'حفظ' : 'حفظ ← إدخال الكميات'}</button>
        <button className="btn ghost" onClick={onCancel}>إلغاء</button>
      </div>
      {product?.id && <button className="btn ghost sm" style={{ color: 'var(--red)' }} onClick={removeProduct}>حذف الصنف</button>}
      {scanFor && <CameraScanner onCode={(code) => setBarcodes((b) => ({ ...b, [scanFor]: code }))} onClose={() => setScanFor(null)} />}
    </>
  )
}
