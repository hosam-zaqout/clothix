import { useState } from 'react'
import { useSession } from '../store/session'
import { cloudConfigured } from '../sync/cloud'
import { toast } from '../ui/toast'

export default function Login() {
  const { login, store, unlinkDevice, createLocalStore } = useSession()
  const [phone, setPhone] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [localForm, setLocalForm] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!phone.trim() || !pass) return setErr('أدخل رقم الجوال وكلمة السر')
    setBusy(true)
    setErr('')
    try {
      await login(phone, pass)
    } catch (e: any) {
      setErr(e.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  if (localForm) return <LocalStoreForm onBack={() => setLocalForm(false)} create={createLocalStore} />

  return (
    <div className="app">
      <form className="login-wrap" onSubmit={submit} style={{ maxWidth: 420, margin: '0 auto' }}>
        <div className="center">
          <div style={{ fontSize: '3rem' }}>👕</div>
          <h1 style={{ fontSize: '2rem', fontWeight: 900 }}>Clothix</h1>
          <div className="muted">{store ? store.name : 'نظام إدارة محلات الملابس'}</div>
        </div>
        <div className="card">
          <div className="field">
            <label>رقم الجوال</label>
            <input inputMode="tel" autoComplete="username" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="059xxxxxxx" />
          </div>
          <div className="field">
            <label>كلمة السر</label>
            <input type="password" autoComplete="current-password" dir="ltr" value={pass} onChange={(e) => setPass(e.target.value)} />
          </div>
          {err && <div className="banner err">{err}</div>}
          <button className="btn" disabled={busy}>{busy ? '...جاري الدخول' : 'دخول'}</button>
        </div>
        {store && (
          <button type="button" className="btn ghost sm" onClick={() => confirm('فصل هذا الجهاز عن المحل؟') && unlinkDevice()}>
            الدخول لمحل آخر
          </button>
        )}
        {!store && !cloudConfigured && (
          <>
            <div className="banner info">السحابة غير مُعدّة على هذه النسخة. تقدر تجرّب بمحل محلي على هذا الجهاز.</div>
            <button type="button" className="btn secondary" onClick={() => setLocalForm(true)}>➕ إنشاء محل تجريبي محلي</button>
          </>
        )}
      </form>
    </div>
  )
}

function LocalStoreForm({ onBack, create }: { onBack: () => void; create: (s: string, m: string, p: string, pw: string) => Promise<void> }) {
  const [f, setF] = useState({ store: '2nice man', name: '', phone: '', pass: '' })
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  async function go(e: React.FormEvent) {
    e.preventDefault()
    if (!f.store || !f.name || !f.phone || f.pass.length < 4) return toast.err('أكمل البيانات (كلمة السر 4 أحرف على الأقل)')
    await create(f.store, f.name, f.phone, f.pass)
  }
  return (
    <div className="app">
      <form className="card" onSubmit={go} style={{ maxWidth: 420, margin: '40px auto' }}>
        <h2 style={{ marginBottom: 14 }}>محل تجريبي محلي</h2>
        <div className="field"><label>اسم المحل</label><input value={f.store} onChange={up('store')} /></div>
        <div className="field"><label>اسم المدير</label><input value={f.name} onChange={up('name')} /></div>
        <div className="field"><label>جوال المدير</label><input dir="ltr" inputMode="tel" value={f.phone} onChange={up('phone')} /></div>
        <div className="field"><label>كلمة السر</label><input dir="ltr" type="password" value={f.pass} onChange={up('pass')} /></div>
        <div className="btn-row">
          <button className="btn">إنشاء</button>
          <button type="button" className="btn ghost" onClick={onBack}>رجوع</button>
        </div>
      </form>
    </div>
  )
}
