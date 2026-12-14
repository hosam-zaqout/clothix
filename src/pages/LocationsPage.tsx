import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, save, uid } from '../db/db'
import type { Location, LocationKind } from '../db/types'
import { logActivity } from '../db/activity'
import { Sheet } from '../ui/Sheet'
import { toast } from '../ui/toast'

export default function LocationsPage() {
  const locs = useLiveQuery(() => db().locations.toArray(), []) || []
  const [edit, setEdit] = useState<Location | 'new' | null>(null)
  const live = locs.filter((l) => !l.deleted).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))

  return (
    <>
      <div className="page-title">
        <h1>🏬 المحلات والمخازن</h1>
        <button className="btn inline" onClick={() => setEdit('new')}>➕ إضافة</button>
      </div>
      <p className="muted" style={{ marginBottom: 12 }}>كل موقع إله مخزونه الخاص، وبتقدر تبيع منه أو تحوّل بضاعة بينه وبين المواقع الثانية.</p>
      {live.map((l) => (
        <div key={l.id} className="cust" onClick={() => setEdit(l)} style={{ opacity: l.active ? 1 : 0.5 }}>
          <div className="name">{l.kind === 'shop' ? '🏪' : '📦'} {l.name}</div>
          <span className={'badge ' + (l.kind === 'shop' ? 'flour' : 'money')}>{l.kind === 'shop' ? 'محل / فرع' : 'مخزن'}</span>
        </div>
      ))}
      {edit && <LocSheet loc={edit === 'new' ? null : edit} count={live.length} onClose={() => setEdit(null)} />}
    </>
  )
}

function LocSheet({ loc, count, onClose }: { loc: Location | null; count: number; onClose: () => void }) {
  const [name, setName] = useState(loc?.name || '')
  const [kind, setKind] = useState<LocationKind>(loc?.kind || 'warehouse')
  const [active, setActive] = useState(loc?.active ?? true)

  async function submit() {
    if (!name.trim()) return toast.err('أدخل الاسم')
    const now = Date.now()
    const row: Location = {
      ...(loc || { id: 'loc_' + uid(), createdAt: now, updatedAt: 0, sort: count + 1 }),
      name: name.trim(), kind, active
    } as Location
    await save('locations', row)
    await logActivity(loc ? 'loc.edit' : 'loc.add', `${loc ? 'تعديل' : 'إضافة'} موقع: ${row.name}`)
    toast.ok('تم الحفظ')
    onClose()
  }

  return (
    <Sheet title={loc ? 'تعديل موقع' : 'موقع جديد'} onClose={onClose}>
      <div className="field"><label>الاسم</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً: مخزن 2" /></div>
      <div className="field">
        <label>النوع</label>
        <div className="seg">
          <button className={kind === 'shop' ? 'on' : ''} onClick={() => setKind('shop')}>🏪 محل / فرع</button>
          <button className={kind === 'warehouse' ? 'on' : ''} onClick={() => setKind('warehouse')}>📦 مخزن</button>
        </div>
      </div>
      {loc && (
        <div className="field toggle-row">
          <label style={{ margin: 0 }}>فعّال</label>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} style={{ width: 22, height: 22 }} />
        </div>
      )}
      <button className="btn" onClick={submit}>حفظ</button>
    </Sheet>
  )
}
