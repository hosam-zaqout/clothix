import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db'
import { loadStock, qtyOf, variantLabel, applyCount } from '../../db/inventory'
import type { Product, Variant } from '../../db/types'
import { PickVariant } from './PickVariant'
import { toast } from '../../ui/toast'

// الجرد: نعدّ القطع بالمسح، والنظام يحسب الفرق ويصحّح المخزون
export default function CountPanel() {
  const locs = (useLiveQuery(() => db().locations.toArray(), []) || []).filter((l) => !l.deleted && l.active).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const stock = useLiveQuery(() => loadStock(), []) || new Map()
  const products = useLiveQuery(() => db().products.toArray(), []) || []
  const variants = useLiveQuery(() => db().variants.toArray(), []) || []
  const counts = useLiveQuery(() => db().stockCounts.orderBy('createdAt').reverse().limit(10).toArray(), []) || []
  const [loc, setLoc] = useState('')
  const [scope, setScope] = useState<'partial' | 'all'>('partial')
  const [counted, setCounted] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const locId = loc || locs[0]?.id || ''
  const name = (id: string) => locs.find((l) => l.id === id)?.name || '—'

  const add = (v: Variant, _p: Product) => setCounted((c) => ({ ...c, [v.id]: (c[v.id] || 0) + 1 }))

  // الأسطر: الممسوحة + (بالجرد الكامل) كل ما عليه رصيد بالموقع
  const ids = new Set(Object.keys(counted))
  if (scope === 'all') for (const v of variants) if (!v.deleted && qtyOf(stock, v.id, locId) !== 0) ids.add(v.id)
  const rows = [...ids].map((id) => {
    const v = variants.find((x) => x.id === id)!
    const p = products.find((x) => x.id === v?.productId)
    return { v, p, expected: qtyOf(stock, id, locId), counted: counted[id] || 0 }
  }).filter((r) => r.v && r.p)
  const diffs = rows.filter((r) => r.counted !== r.expected)

  async function submit() {
    if (!rows.length) return toast.err('امسح القطع أولاً')
    const msg = scope === 'all'
      ? `جرد كامل لـ${name(locId)}: أي صنف ما انمسح رح يصير رصيده صفر. ${diffs.length} صنف فيه فرق. تأكيد؟`
      : `تطبيق الجرد على ${rows.length} صنف (${diffs.length} فيه فرق)؟`
    if (!confirm(msg)) return
    setBusy(true)
    try {
      await applyCount(locId, rows.map((r) => ({ variantId: r.v.id, productId: r.p!.id, expected: r.expected, counted: r.counted })), scope)
      toast.ok('تم تطبيق الجرد')
      setCounted({})
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="row2">
        <div className="field">
          <label>الموقع</label>
          <select value={locId} onChange={(e) => { setLoc(e.target.value); setCounted({}) }}>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </div>
        <div className="field">
          <label>نوع الجرد</label>
          <select value={scope} onChange={(e) => setScope(e.target.value as any)}>
            <option value="partial">جزئي (الأصناف الممسوحة فقط)</option>
            <option value="all">كامل (كل الموقع)</option>
          </select>
        </div>
      </div>
      <div className="banner info">امسح كل قطعة بالكاميرا أو القارئ — كل مسحة = قطعة. أو عدّل العدد يدوياً.</div>
      <PickVariant onPick={add} continuous />
      {rows.length > 0 && (
        <div className="scroll-x">
          <table className="qty-grid" style={{ marginBottom: 12 }}>
            <thead><tr><th>الصنف</th><th>بالنظام</th><th>المعدود</th><th>الفرق</th></tr></thead>
            <tbody>
              {rows.sort((a, b) => Math.abs(b.counted - b.expected) - Math.abs(a.counted - a.expected)).map((r) => {
                const d = r.counted - r.expected
                return (
                  <tr key={r.v.id}>
                    <td style={{ textAlign: 'right' }}>{r.p!.name} <span className="muted">#{r.p!.code}</span><div className="muted" style={{ fontSize: '0.78rem' }}>{variantLabel(r.v)}</div></td>
                    <td>{r.expected}</td>
                    <td><input inputMode="numeric" value={r.counted} onChange={(e) => setCounted({ ...counted, [r.v.id]: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></td>
                    <td className={d < 0 ? 'neg' : d > 0 ? 'pos' : 'zero'}>{d > 0 ? '+' : ''}{d}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && <button className="btn" disabled={busy} onClick={submit}>✅ تطبيق الجرد ({diffs.length} فرق)</button>}
      <h3 style={{ margin: '20px 0 8px' }}>الجرود السابقة</h3>
      {counts.filter((c) => !c.deleted).map((c) => {
        const d = c.lines.reduce((s, l) => s + (l.counted - l.expected), 0)
        return (
          <div key={c.id} className="tx">
            <div className="tx-top">
              <span className="tx-title">{name(c.locationId)} · {c.scope === 'all' ? 'كامل' : 'جزئي'}</span>
              <b className={d < 0 ? 'neg' : d > 0 ? 'pos' : ''}>{d > 0 ? '+' : ''}{d}</b>
            </div>
            <div className="tx-body">{c.lines.length} صنف · {new Date(c.createdAt).toLocaleString('ar')}</div>
          </div>
        )
      })}
    </>
  )
}
