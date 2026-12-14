import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, save, uid, normPhone, hashPassword } from '../db/db'
import type { User, Role } from '../db/types'
import { useSession } from '../store/session'
import { logActivity } from '../db/activity'
import { cloudConfigured, rpc } from '../sync/cloud'
import { Sheet } from '../ui/Sheet'
import { toast } from '../ui/toast'

export default function UsersPage() {
  const users = useLiveQuery(() => db().users.toArray(), []) || []
  const [edit, setEdit] = useState<User | 'new' | null>(null)
  const live = users.filter((u) => !u.deleted).sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'manager' ? -1 : 1))

  return (
    <>
      <div className="page-title">
        <h1>👥 المستخدمون</h1>
        <button className="btn inline" onClick={() => setEdit('new')}>➕ إضافة</button>
      </div>
      <div className="banner info">
        <b>المدير:</b> كل الصلاحيات. <b>الموظف:</b> بيع وتحصيل ومرتجعات ويشوف الأصناف والكميات وسعر البيع — بدون التكلفة والأرباح والأرصدة.
      </div>
      {live.map((u) => (
        <div key={u.id} className="cust" onClick={() => setEdit(u)} style={{ opacity: u.active ? 1 : 0.5 }}>
          <div>
            <div className="name">{u.name}</div>
            <div className="meta" dir="ltr" style={{ textAlign: 'right' }}>{u.phone}</div>
          </div>
          <div className="bal">
            <span className={'badge ' + (u.role === 'manager' ? 'flour' : 'money')}>{u.role === 'manager' ? 'مدير' : 'موظف'}</span>
            {!u.active && <small>موقوف</small>}
            {u.dailyWage ? <small>يومية {u.dailyWage} ₪</small> : null}
          </div>
        </div>
      ))}
      {edit && <UserSheet user={edit === 'new' ? null : edit} all={live} onClose={() => setEdit(null)} />}
    </>
  )
}

function UserSheet({ user, all, onClose }: { user: User | null; all: User[]; onClose: () => void }) {
  const me = useSession((s) => s.user)!
  const [name, setName] = useState(user?.name || '')
  const [phone, setPhone] = useState(user?.phone || '')
  const [role, setRole] = useState<Role>(user?.role || 'employee')
  const [wage, setWage] = useState(user?.dailyWage ? String(user.dailyWage) : '')
  const [active, setActive] = useState(user?.active ?? true)
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)

  const managers = all.filter((u) => u.role === 'manager' && u.active)
  const isLastManager = !!user && user.role === 'manager' && managers.length <= 1

  async function submit() {
    const p = normPhone(phone)
    if (!name.trim()) return toast.err('أدخل الاسم')
    if (p.length < 9) return toast.err('رقم الجوال غير صحيح')
    if (!user && pass.length < 4) return toast.err('كلمة السر 4 أحرف على الأقل')
    if (pass && pass.length < 4) return toast.err('كلمة السر 4 أحرف على الأقل')
    if (isLastManager && (role !== 'manager' || !active)) return toast.err('لازم يضل مدير واحد فعّال على الأقل')
    if (all.some((u) => u.phone === p && u.id !== user?.id)) return toast.err('رقم الجوال مستخدم لشخص آخر')
    setBusy(true)
    try {
      // الجوال هو اسم الدخول — لازم يكون فريد بين كل المحلات
      if (cloudConfigured && navigator.onLine && !useSession.getState().store?.local) {
        const taken = await rpc<boolean>('phone_taken', { p_phone: p, p_user: user?.id || '' }).catch(() => false)
        if (taken) {
          setBusy(false)
          return toast.err('رقم الجوال مسجّل بمحل آخر')
        }
      }
      const now = Date.now()
      const row: User = {
        ...(user || { id: 'u_' + uid(), createdAt: now, updatedAt: 0, passHash: '', createdBy: me.id }),
        name: name.trim(), phone: p, role, active,
        dailyWage: wage ? Number(wage) : undefined
      } as User
      if (pass) row.passHash = await hashPassword(pass)
      await save('users', row)
      const roleTxt = role === 'manager' ? 'مدير' : 'موظف'
      await logActivity(user ? 'user.edit' : 'user.add', `${user ? 'تعديل' : 'إضافة'} مستخدم: ${row.name} (${roleTxt})${pass && user ? ' + تغيير كلمة السر' : ''}`)
      toast.ok('تم الحفظ')
      onClose()
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!user) return
    if (user.id === me.id) return toast.err('ما بتقدر تحذف حسابك')
    if (isLastManager) return toast.err('لازم يضل مدير واحد على الأقل')
    if (!confirm(`حذف ${user.name}؟ سجلاته السابقة تبقى محفوظة.`)) return
    await save('users', { ...user, deleted: true, active: false })
    await logActivity('user.delete', `حذف مستخدم: ${user.name}`, { flag: true })
    onClose()
  }

  return (
    <Sheet title={user ? 'تعديل مستخدم' : 'مستخدم جديد'} onClose={onClose}>
      <div className="field"><label>الاسم</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label>رقم الجوال (للدخول)</label><input dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
      <div className="field">
        <label>الصلاحية</label>
        <div className="seg">
          <button className={role === 'employee' ? 'on' : ''} onClick={() => setRole('employee')}>موظف</button>
          <button className={role === 'manager' ? 'on' : ''} onClick={() => setRole('manager')}>مدير</button>
        </div>
      </div>
      <div className="row2">
        <div className="field"><label>الأجر اليومي ₪ (اختياري)</label><input inputMode="decimal" value={wage} onChange={(e) => setWage(e.target.value)} /></div>
        <div className="field"><label>{user ? 'كلمة سر جديدة (اتركها فاضية)' : 'كلمة السر'}</label><input dir="ltr" type="password" value={pass} onChange={(e) => setPass(e.target.value)} /></div>
      </div>
      {user && (
        <div className="field toggle-row">
          <label style={{ margin: 0 }}>الحساب فعّال</label>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} style={{ width: 22, height: 22 }} />
        </div>
      )}
      <button className="btn" disabled={busy} onClick={submit}>حفظ</button>
      {user && user.id !== me.id && (
        <button className="btn ghost sm" style={{ marginTop: 10, color: 'var(--red)' }} onClick={remove}>حذف المستخدم</button>
      )}
    </Sheet>
  )
}
