import { todayId } from '../db/db'
import { buildBackupJson, backupFilename } from './backup'
import { useSession } from '../store/session'

// النسخ اليومي على جوجل درايف (صلاحية drive.file: التطبيق يشوف ملفاته فقط)
// الربط خاص بكل محل على هالجهاز (ربط محل تجريبي ما بيأثر على محل زبون)
const sid = () => useSession.getState().store?.id || 'x'
const LS = {
  get on() { return 'clothix_drive_on_' + sid() },
  get last() { return 'clothix_drive_last_' + sid() },
  get folder() { return 'clothix_drive_folder_' + sid() },
  get email() { return 'clothix_drive_email_' + sid() },
  client: 'clothix_gclient'
}
const FOLDER = 'نسخ Clothix'
const SCOPE = 'https://www.googleapis.com/auth/drive.file email'

export const driveOn = () => localStorage.getItem(LS.on) === '1'
export const driveEmail = () => localStorage.getItem(LS.email) || ''
export const driveLast = () => localStorage.getItem(LS.last) || ''
export const clientId = () => (import.meta.env.VITE_GOOGLE_CLIENT_ID as string) || localStorage.getItem(LS.client) || ''
export const builtInClient = () => !!import.meta.env.VITE_GOOGLE_CLIENT_ID
export const setClientId = (v: string) => localStorage.setItem(LS.client, v.trim())

let gis: Promise<void> | null = null
function loadGis(): Promise<void> {
  if (gis) return gis
  gis = new Promise((res, rej) => {
    if ((window as any).google?.accounts?.oauth2) return res()
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.onload = () => res()
    s.onerror = () => { gis = null; rej(new Error('تعذّر تحميل مكتبة جوجل — تأكد من الإنترنت')) }
    document.head.appendChild(s)
  })
  return gis
}

let token = ''
let expiry = 0
let tokenStore = ''
async function getToken(silent: boolean): Promise<string> {
  if (tokenStore !== sid()) { token = ''; expiry = 0 } // ما نستعمل توكن محل لمحل ثاني
  if (token && Date.now() < expiry) return token
  const cid = clientId()
  if (!cid) throw new Error('ما في Google Client ID')
  await loadGis()
  return new Promise((res, rej) => {
    const c = (window as any).google.accounts.oauth2.initTokenClient({
      client_id: cid, scope: SCOPE, prompt: silent ? '' : 'consent', login_hint: driveEmail() || undefined,
      callback: (r: any) => {
        if (r.error) return rej(new Error(r.error))
        token = r.access_token
        tokenStore = sid()
        expiry = Date.now() + (Number(r.expires_in || 3600) - 60) * 1000
        res(token)
      },
      error_callback: (e: any) => rej(new Error(e?.type === 'popup_closed' ? 'تم إغلاق نافذة جوجل' : e?.type || 'فشل الدخول'))
    })
    c.requestAccessToken()
  })
}

const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

async function folderId(t: string): Promise<string> {
  const cached = localStorage.getItem(LS.folder)
  if (cached) return cached
  const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)
  const j = await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, { headers: auth(t) })).json()
  let id = j.files?.[0]?.id
  if (!id) {
    const r = await fetch('https://www.googleapis.com/drive/v3/files', { method: 'POST', headers: { ...auth(t), 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })
    id = (await r.json()).id
  }
  if (!id) throw new Error('تعذّر إنشاء مجلد درايف')
  localStorage.setItem(LS.folder, id)
  return id
}

export async function driveConnect(): Promise<string> {
  const t = await getToken(false)
  const u = await (await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: auth(t) })).json().catch(() => ({}))
  if (u.email) localStorage.setItem(LS.email, u.email)
  await folderId(t)
  localStorage.setItem(LS.on, '1')
  return u.email || ''
}

export function driveDisconnect() {
  token = ''; expiry = 0; tokenStore = ''
  for (const k of [LS.on, LS.email, LS.folder]) localStorage.removeItem(k)
}

export async function driveUpload(silent = false): Promise<void> {
  const t = await getToken(silent)
  const fid = await folderId(t)
  const name = backupFilename()
  const json = await buildBackupJson()
  const q = encodeURIComponent(`name='${name}' and '${fid}' in parents and trashed=false`)
  const ex = (await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, { headers: auth(t) })).json()).files?.[0]?.id
  let r: Response
  if (ex) {
    r = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${ex}?uploadType=media`, { method: 'PATCH', headers: { ...auth(t), 'Content-Type': 'application/json' }, body: json })
  } else {
    const b = 'clothix' + Math.random().toString(36).slice(2)
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [fid] })}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${b}--`
    r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { ...auth(t), 'Content-Type': `multipart/related; boundary=${b}` }, body })
  }
  if (r.status === 404) { localStorage.removeItem(LS.folder); throw new Error('المجلد انحذف من درايف — جرّب مرة ثانية') }
  if (!r.ok) throw new Error('فشل الرفع (' + r.status + ')')
  localStorage.setItem(LS.last, todayId())
}

// تشغيل تلقائي مرة باليوم عند فتح التطبيق (بدون نوافذ — لو احتاج دخول بيتجاهل)
export async function dailyDriveBackup(): Promise<'ok' | 'skip' | 'error'> {
  if (!driveOn() || !clientId() || driveLast() === todayId() || !navigator.onLine) return 'skip'
  try { await driveUpload(true); return 'ok' } catch { return 'error' }
}
