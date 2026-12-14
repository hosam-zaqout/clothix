import { useRef, useState } from 'react'
import { downloadBackup, restoreBackup } from './backup'
import { builtInClient, clientId, driveConnect, driveDisconnect, driveEmail, driveLast, driveOn, driveUpload, setClientId } from './drive'
import { toast } from '../ui/toast'

export function BackupSection() {
  const [on, setOn] = useState(driveOn())
  const [email, setEmail] = useState(driveEmail())
  const [cid, setCid] = useState(clientId())
  const [busy, setBusy] = useState('')
  const [, force] = useState(0)
  const file = useRef<HTMLInputElement>(null)

  const run = async (k: string, fn: () => Promise<any>) => {
    setBusy(k)
    try { await fn() } catch (e: any) { toast.err(e.message) } finally { setBusy(''); force((x) => x + 1) }
  }

  return (
    <div className="card">
      <h3 style={{ marginBottom: 6 }}>💾 النسخ الاحتياطي</h3>
      <p className="muted" style={{ marginBottom: 10, fontSize: '0.85rem' }}>بياناتك محفوظة على السيرفر تلقائياً. هاي نسخة إضافية بإيدك للأمان.</p>
      <div className="btn-row">
        <button className="btn secondary" disabled={busy === 'dl'} onClick={() => run('dl', async () => { await downloadBackup(); toast.ok('تم تنزيل الملف') })}>⬇️ تنزيل نسخة على الجهاز</button>
        <button className="btn ghost" onClick={() => file.current?.click()}>⬆️ استرجاع من ملف</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f || !confirm('استرجاع النسخة؟ السجلات اللي فيها رح ترجع زي ما كانت وتنرفع لكل الأجهزة.')) return
          void run('rs', async () => toast.ok(`تم استرجاع ${await restoreBackup(await f.text())} سجل`))
        }} />
      </div>

      <h3 style={{ margin: '14px 0 8px' }}>☁️ جوجل درايف — نسخة يومية تلقائية</h3>
      {!builtInClient() && !on && (
        <div className="field">
          <label>Google Client ID</label>
          <input dir="ltr" value={cid} onChange={(e) => { setCid(e.target.value); setClientId(e.target.value) }} placeholder="xxxx.apps.googleusercontent.com" />
        </div>
      )}
      {!on ? (
        <button className="btn" disabled={!cid || busy === 'cn'} onClick={() => run('cn', async () => { setEmail(await driveConnect()); setOn(true); await driveUpload(); toast.ok('تم الربط ورفع أول نسخة') })}>🔗 ربط حساب جوجل</button>
      ) : (
        <>
          <div className="muted" style={{ marginBottom: 8 }}>متصل: <b dir="ltr">{email || '—'}</b> · آخر نسخة: {driveLast() || '—'}</div>
          <div className="muted" style={{ fontSize: '0.8rem', marginBottom: 8 }}>بترتفع نسخة كل يوم أول ما تفتح البرنامج، بمجلد «نسخ Clothix» على درايف.</div>
          <div className="btn-row">
            <button className="btn secondary" disabled={busy === 'up'} onClick={() => run('up', async () => { await driveUpload(); toast.ok('تم الرفع على درايف') })}>☁️ رفع الآن</button>
            <button className="btn ghost" onClick={() => { driveDisconnect(); setOn(false); setEmail('') }}>فصل</button>
          </div>
        </>
      )}
    </div>
  )
}
