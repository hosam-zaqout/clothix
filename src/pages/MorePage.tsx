import { useState } from 'react'
import { useSession, isManager, subscriptionState } from '../store/session'
import { db, save, hashPassword } from '../db/db'
import { logActivity } from '../db/activity'
import { go, type NavItem } from '../App'
import { SyncBadge } from '../ui/SyncBadge'
import { useSync } from '../sync/engine'
import { toast } from '../ui/toast'
import { BackupSection } from '../backup/BackupSection'

export default function MorePage({ items }: { items: NavItem[] }) {
  const { user, store, isDev, logout } = useSession()
  const lastAt = useSync((s) => s.lastAt)
  const sub = subscriptionState(store)
  const [old, setOld] = useState('')
  const [nw, setNw] = useState('')

  async function changePass() {
    if (nw.length < 4) return toast.err('كلمة السر 4 أحرف على الأقل')
    const u = await db().users.get(user!.id)
    if (!u || u.passHash !== (await hashPassword(old))) return toast.err('كلمة السر الحالية غير صحيحة')
    await save('users', { ...u, passHash: await hashPassword(nw) })
    await logActivity('user.pass', 'غيّر كلمة السر')
    setOld('')
    setNw('')
    toast.ok('تم تغيير كلمة السر')
  }

  return (
    <>
      <div className="page-title"><h1>⚙️ المزيد</h1></div>
      <div className="grid-menu" style={{ marginBottom: 14 }}>
        {items.filter((n) => !n.mobile).map((n) => (
          <div key={n.id} className={'tile' + (n.soon ? ' disabled' : '')} onClick={() => go(n.id)}>
            <span className="ic">{n.icon}</span>{n.label}
            {n.soon && <span className="soon">قريباً</span>}
          </div>
        ))}
      </div>

      <div className="card">
        <div className="stat"><b>{user!.name}</b> <span className="muted">· {isManager(user) ? 'مدير' : 'موظف'}</span></div>
        <div className="muted" style={{ margin: '6px 0' }}>
          المحل: {store!.name}
          {isManager(user) && !store!.local && (
            <> · الاشتراك: {store!.active ? (store!.expiresAt ? `حتى ${store!.expiresAt} (${sub.daysLeft} يوم)` : 'مفتوح') : 'موقوف'}</>
          )}
        </div>
        <SyncBadge />
        {lastAt > 0 && <div className="muted" style={{ fontSize: '0.8rem', marginTop: 6 }}>آخر مزامنة: {new Date(lastAt).toLocaleTimeString('ar')}</div>}
      </div>

      {!isDev && (
        <div className="card">
          <h3 style={{ marginBottom: 10 }}>🔑 تغيير كلمة السر</h3>
          <div className="row2">
            <div className="field"><label>الحالية</label><input type="password" dir="ltr" value={old} onChange={(e) => setOld(e.target.value)} /></div>
            <div className="field"><label>الجديدة</label><input type="password" dir="ltr" value={nw} onChange={(e) => setNw(e.target.value)} /></div>
          </div>
          <button className="btn secondary sm" onClick={changePass}>تغيير</button>
        </div>
      )}

      <button className="btn ghost" onClick={logout}>🚪 تسجيل الخروج</button>
      {isManager(user) && <BackupSection />}
    </>
  )
}
