import { useEffect, useState } from 'react'
import { cloudConfigured, rpc } from '../sync/cloud'
import { hashPassword, normPhone, uid, todayId } from '../db/db'
import { useSession } from '../store/session'
import { Sheet } from '../ui/Sheet'
import { Toaster, toast } from '../ui/toast'

interface DevStore {
  id: string
  name: string
  key: string
  active: boolean
  expires_at: string | null
  notes: string | null
  created_at: string
  users: number
  docs: number
}

const K_SECRET = 'clothix_dev_secret'

// لوحة المطوّر: إدارة المحلات والاشتراكات والدخول لأي محل للاختبار
export default function DevPanel() {
  const [secret, setSecret] = useState(sessionStorage.getItem(K_SECRET) || '')
  const [authed, setAuthed] = useState(false)
  const [stores, setStores] = useState<DevStore[]>([])
  const [edit, setEdit] = useState<DevStore | 'new' | null>(null)
  const [busy, setBusy] = useState(false)

  async function load(s = secret) {
    setBusy(true)
    try {
      const list = await rpc<DevStore[]>('dev_list_stores', { p_secret: s })
      setStores(list || [])
      setAuthed(true)
      sessionStorage.setItem(K_SECRET, s)
    } catch (e: any) {
      toast.err(e.message)
      setAuthed(false)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (secret && cloudConfigured) void load()
  }, [])

  if (!cloudConfigured)
    return <div className="app"><div className="banner err">لوحة المطوّر تحتاج إعداد السحابة (VITE_SUPABASE_URL / VITE_SUPABASE_KEY)</div></div>

  if (!authed)
    return (
      <div className="app">
        <form className="card" style={{ maxWidth: 400, margin: '60px auto' }} onSubmit={(e) => { e.preventDefault(); void load() }}>
          <h2 style={{ marginBottom: 14 }}>🛠️ لوحة المطوّر</h2>
          <div className="field"><label>رمز المطوّر</label><input type="password" dir="ltr" value={secret} onChange={(e) => setSecret(e.target.value)} /></div>
          <button className="btn" disabled={busy}>دخول</button>
        </form>
        <Toaster />
      </div>
    )

  const today = todayId()
  return (
    <div className="app">
      <div className="page-title">
        <h1>🛠️ لوحة المطوّر</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn inline secondary" onClick={() => load()}>🔄</button>
          <button className="btn inline" onClick={() => setEdit('new')}>➕ محل جديد</button>
        </div>
      </div>
      <div className="kpi-grid" style={{ marginBottom: 14 }}>
        <div className="kpi"><div className="kpi-label">المحلات</div><div className="kpi-value">{stores.length}</div></div>
        <div className="kpi"><div className="kpi-label">فعّالة</div><div className="kpi-value pos">{stores.filter((s) => s.active && (!s.expires_at || s.expires_at >= today)).length}</div></div>
      </div>
      {stores.map((s) => {
        const expired = !!s.expires_at && s.expires_at < today
        return (
          <div key={s.id} className="card">
            <div className="tx-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b style={{ fontSize: '1.1rem' }}>{s.name}</b>
              <span className={'badge ' + (!s.active || expired ? 'rev' : 'money')}>{!s.active ? 'موقوف' : expired ? 'منتهي' : 'فعّال'}</span>
            </div>
            <div className="muted" style={{ fontSize: '0.85rem', margin: '6px 0 10px' }}>
              ينتهي: {s.expires_at || 'بدون'} · مستخدمون: {s.users} · سجلات: {s.docs}{s.notes ? ' · ' + s.notes : ''}
            </div>
            <div className="btn-row" style={{ marginBottom: 0 }}>
              <button className="btn sm secondary" onClick={() => setEdit(s)}>✏️ الاشتراك</button>
              <button className="btn sm" onClick={() => enter(s)}>🚪 دخول للمحل</button>
            </div>
          </div>
        )
      })}
      {edit && <StoreSheet secret={secret} store={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => load()} />}
      <Toaster />
    </div>
  )
}

async function enter(s: DevStore) {
  await useSession.getState().devEnter(s)
  window.location.hash = '/home'
}

function addDays(base: string | null, days: number): string {
  const today = todayId()
  const from = base && base > today ? base : today
  const d = new Date(from + 'T00:00:00')
  d.setDate(d.getDate() + days)
  return todayId(d)
}

function StoreSheet({ secret, store, onClose, onSaved }: { secret: string; store: DevStore | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(store?.name || '')
  const [expires, setExpires] = useState(store?.expires_at || addDays(null, 30))
  const [active, setActive] = useState(store?.active ?? true)
  const [notes, setNotes] = useState(store?.notes || '')
  const [mName, setMName] = useState('')
  const [mPhone, setMPhone] = useState('')
  const [mPass, setMPass] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!name.trim()) return toast.err('أدخل اسم المحل')
    if (!store && (!mName.trim() || normPhone(mPhone).length < 9 || mPass.length < 4)) return toast.err('أكمل بيانات المدير الأول')
    setBusy(true)
    try {
      if (!store) {
        const taken = await rpc<boolean>('phone_taken', { p_phone: normPhone(mPhone), p_user: '' })
        if (taken) throw new Error('رقم جوال المدير مسجّل بمحل آخر')
      }
      const saved = await rpc('dev_save_store', {
        p_secret: secret,
        p: { id: store?.id || null, name: name.trim(), active, expires_at: expires || '', notes }
      })
      if (!store) await seedCloudStore(saved.id, saved.key, mName, mPhone, mPass)
      toast.ok('تم الحفظ')
      onSaved()
      onClose()
    } catch (e: any) {
      toast.err(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title={store ? 'اشتراك: ' + store.name : 'محل جديد'} onClose={onClose}>
      <div className="field"><label>اسم المحل</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field">
        <label>ينتهي الاشتراك بتاريخ (فاضي = بدون انتهاء)</label>
        <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
        <div className="seg" style={{ marginTop: 8 }}>
          <button onClick={() => setExpires(addDays(expires, 30))}>+ شهر</button>
          <button onClick={() => setExpires(addDays(expires, 90))}>+ 3 شهور</button>
          <button onClick={() => setExpires(addDays(expires, 365))}>+ سنة</button>
          <button onClick={() => setExpires('')}>بدون</button>
        </div>
      </div>
      <div className="field toggle-row">
        <label style={{ margin: 0 }}>المحل فعّال</label>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} style={{ width: 22, height: 22 }} />
      </div>
      <div className="field"><label>ملاحظات</label><input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      {!store && (
        <div className="card" style={{ background: 'var(--surface-2)' }}>
          <h3 style={{ marginBottom: 10 }}>المدير الأول</h3>
          <div className="field"><label>الاسم</label><input value={mName} onChange={(e) => setMName(e.target.value)} /></div>
          <div className="row2">
            <div className="field"><label>الجوال</label><input dir="ltr" inputMode="tel" value={mPhone} onChange={(e) => setMPhone(e.target.value)} /></div>
            <div className="field"><label>كلمة السر</label><input dir="ltr" value={mPass} onChange={(e) => setMPass(e.target.value)} /></div>
          </div>
        </div>
      )}
      <button className="btn" disabled={busy} onClick={submit}>{busy ? '...' : 'حفظ'}</button>
    </Sheet>
  )
}

// بيانات البداية للمحل الجديد على السحابة مباشرة: المدير + المحل + مخزن
async function seedCloudStore(storeId: string, key: string, name: string, phone: string, pass: string) {
  const now = Date.now()
  const rows = [
    { tbl: 'users', id: 'u_' + uid(), data: { name: name.trim(), phone: normPhone(phone), passHash: await hashPassword(pass), role: 'manager', active: true } },
    { tbl: 'locations', id: 'loc_shop', data: { name: 'المحل', kind: 'shop', active: true, sort: 1 } },
    { tbl: 'locations', id: 'loc_wh1', data: { name: 'مخزن 1', kind: 'warehouse', active: true, sort: 2 } }
  ].map((r) => ({ ...r, data: { ...r.data, id: r.id, createdAt: now, updatedAt: now }, updated_at: now }))
  await rpc('sync_push', { p_store: storeId, p_key: key, p_rows: rows })
}
