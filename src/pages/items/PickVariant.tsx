import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db'
import { findByCode, variantLabel, qtyOf, type Qty } from '../../db/inventory'
import type { Product, Variant } from '../../db/types'
import { ScanInput } from '../../ui/Scanner'
import { Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'

// اختيار قطعة (موديل + مقاس/لون) بالمسح أو البحث — يُستخدم بالتحويل والجرد والبيع لاحقاً
export function PickVariant({ onPick, stock, locationId, continuous }: {
  onPick: (v: Variant, p: Product) => void
  stock?: Qty
  locationId?: string
  continuous?: boolean
}) {
  const [q, setQ] = useState('')
  const [choose, setChoose] = useState<Product | null>(null)
  const products = useLiveQuery(() => db().products.toArray(), []) || []
  const term = q.trim().toLowerCase()
  const matches = term.length >= 1
    ? products.filter((p) => !p.deleted && p.active && (p.name.toLowerCase().includes(term) || p.code.toLowerCase().includes(term))).slice(0, 8)
    : []

  async function onCode(code: string) {
    const r = await findByCode(code)
    if (!r?.product) return toast.err('الكود غير موجود: ' + code)
    setQ('')
    if (r.variant) return onPick(r.variant, r.product)
    await pickProduct(r.product)
  }

  async function pickProduct(p: Product) {
    const vs = (await db().variants.where('productId').equals(p.id).toArray()).filter((v) => !v.deleted)
    setQ('')
    if (vs.length === 1) onPick(vs[0], p)
    else setChoose(p)
  }

  return (
    <>
      <ScanInput value={q} onChange={setQ} onCode={onCode} continuous={continuous} />
      {matches.length > 0 && (
        <div className="card" style={{ padding: 6, marginTop: -4 }}>
          {matches.map((p) => (
            <div key={p.id} className="line" style={{ cursor: 'pointer', marginBottom: 4 }} onClick={() => pickProduct(p)}>
              <div className="grow"><b>{p.name}</b> <span className="muted">#{p.code}</span></div>
              <span className="muted">{p.price} ₪</span>
            </div>
          ))}
        </div>
      )}
      {choose && <VariantChooser product={choose} stock={stock} locationId={locationId} onPick={(v) => { onPick(v, choose); setChoose(null) }} onClose={() => setChoose(null)} />}
    </>
  )
}

function VariantChooser({ product, stock, locationId, onPick, onClose }: {
  product: Product; stock?: Qty; locationId?: string; onPick: (v: Variant) => void; onClose: () => void
}) {
  const vs = (useLiveQuery(() => db().variants.where('productId').equals(product.id).toArray(), [product.id]) || []).filter((v) => !v.deleted)
  return (
    <Sheet title={`${product.name} — اختر المقاس/اللون`} onClose={onClose}>
      <div className="grid-menu">
        {vs.sort((a, b) => a.size.localeCompare(b.size, 'ar', { numeric: true }) || a.color.localeCompare(b.color, 'ar')).map((v) => {
          const q = stock ? qtyOf(stock, v.id, locationId) : null
          return (
            <div key={v.id} className={'tile' + (q === 0 ? ' disabled' : '')} style={{ padding: 12 }} onClick={() => onPick(v)}>
              {variantLabel(v)}
              {q !== null && <span className="soon">{q} قطعة</span>}
            </div>
          )
        })}
      </div>
    </Sheet>
  )
}
