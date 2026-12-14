import { create } from 'zustand'
import { db, openStoreDb, save, uid, normPhone, hashPassword, todayId } from '../db/db'
import type { StoreInfo, User, Location } from '../db/types'
import { cloudConfigured, rpc } from '../sync/cloud'
import { startSync, stopSync } from '../sync/engine'

const K_STORE = 'clothix_store'
const K_SESSION = 'clothix_session'

interface Session {
  ready: boolean
  store: StoreInfo | null
  user: User | null
  isDev: boolean
  version: number // يزيد عند وصول بيانات من السحابة لتحديث الواجهة
  init: () => Promise<void>
  login: (phone: string, password: string) => Promise<void>
  logout: () => void
  unlinkDevice: () => void
  createLocalStore: (storeName: string, managerName: string, phone: string, password: string) => Promise<void>
  devEnter: (s: { id: string; name: string; key: string; active: boolean; expires_at: string | null }) => Promise<void>
  refreshUser: () => Promise<void>
}

function readJson<T>(k: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null')
  } catch {
    return null
  }
}

function persistStore(s: StoreInfo | null) {
  if (s) localStorage.setItem(K_STORE, JSON.stringify(s))
  else localStorage.removeItem(K_STORE)
}

const DEV_USER: User = {
  id: 'dev', name: 'المطوّر', phone: '', passHash: '', role: 'manager', active: true, createdAt: 0, updatedAt: 0
}

export const useSession = create<Session>((set, get) => {
  function attach(store: StoreInfo) {
    openStoreDb(store.id)
    startSync(store, {
      onStatus: (st) => {
        const cur = get().store
        if (!cur) return
        const next: StoreInfo = { ...cur, name: st.name, active: st.active, expiresAt: st.expires_at, checkedAt: Date.now() }
        persistStore(next)
        set({ store: next })
      },
      onPulled: () => {
        set({ version: get().version + 1 })
        void get().refreshUser()
      }
    })
  }

  return {
    ready: false,
    store: null,
    user: null,
    isDev: false,
    version: 0,

    init: async () => {
      const store = readJson<StoreInfo>(K_STORE)
      const sess = readJson<{ userId: string; dev?: boolean }>(K_SESSION)
      if (store) {
        attach(store)
        let user: User | null = null
        if (sess?.dev) user = DEV_USER
        else if (sess?.userId) {
          const u = await db().users.get(sess.userId)
          if (u && !u.deleted && u.active) user = u
        }
        set({ store, user, isDev: !!sess?.dev })
      }
      set({ ready: true })
    },

    // الدخول: نجرّب محلياً أولاً (يعمل بدون نت)، ثم السحابة
    login: async (phoneRaw, password) => {
      const phone = normPhone(phoneRaw)
      const hash = await hashPassword(password)
      const cur = get().store
      if (cur) {
        const u = (await db().users.where('phone').equals(phone).toArray()).find(
          (x) => !x.deleted && x.active && x.passHash === hash
        )
        if (u) {
          localStorage.setItem(K_SESSION, JSON.stringify({ userId: u.id }))
          set({ user: u, isDev: false })
          return
        }
      }
      if (!cloudConfigured) throw new Error('رقم الجوال أو كلمة السر غير صحيحة')
      if (!navigator.onLine) throw new Error('أول دخول على هذا الجهاز يحتاج إنترنت')
      const res = await rpc('app_login', { p_phone: phone, p_hash: hash })
      const st: StoreInfo = {
        id: res.store.id, name: res.store.name, key: res.store.key, active: res.store.active,
        expiresAt: res.store.expires_at, checkedAt: Date.now()
      }
      stopSync()
      persistStore(st)
      attach(st)
      // نحفظ المستخدم محلياً بدون طابور رفع (هو موجود على السحابة)
      await db().users.put(res.user)
      localStorage.setItem(K_SESSION, JSON.stringify({ userId: res.user.id }))
      set({ store: st, user: res.user, isDev: false })
    },

    logout: () => {
      localStorage.removeItem(K_SESSION)
      set({ user: null, isDev: false })
    },

    // فصل الجهاز عن المحل (للدخول لمحل آخر). البيانات المحلية تبقى.
    unlinkDevice: () => {
      stopSync()
      localStorage.removeItem(K_SESSION)
      persistStore(null)
      set({ store: null, user: null, isDev: false })
    },

    // محل محلي تجريبي (بدون سحابة) — للتجربة على جهاز واحد
    createLocalStore: async (storeName, managerName, phoneRaw, password) => {
      const st: StoreInfo = {
        id: 'local_' + uid(), name: storeName, key: '', active: true, expiresAt: null, checkedAt: Date.now(), local: true
      }
      persistStore(st)
      attach(st)
      const u = await seedNewStore(managerName, phoneRaw, password)
      localStorage.setItem(K_SESSION, JSON.stringify({ userId: u.id }))
      set({ store: st, user: u, isDev: false })
    },

    // دخول المطوّر لأي محل (بصلاحيات مدير)
    devEnter: async (s) => {
      stopSync()
      const st: StoreInfo = { id: s.id, name: s.name, key: s.key, active: s.active, expiresAt: s.expires_at, checkedAt: Date.now() }
      persistStore(st)
      attach(st)
      localStorage.setItem(K_SESSION, JSON.stringify({ userId: 'dev', dev: true }))
      set({ store: st, user: DEV_USER, isDev: true })
    },

    refreshUser: async () => {
      const u = get().user
      if (!u || u.id === 'dev') return
      const fresh = await db().users.get(u.id)
      if (!fresh || fresh.deleted || !fresh.active) get().logout()
      else set({ user: fresh })
    }
  }
})

// بيانات البداية لمحل جديد: المدير الأول + المحل + مخزن
export async function seedNewStore(managerName: string, phoneRaw: string, password: string): Promise<User> {
  const now = Date.now()
  const u: User = {
    id: 'u_' + uid(), name: managerName.trim(), phone: normPhone(phoneRaw), passHash: await hashPassword(password),
    role: 'manager', active: true, createdAt: now, updatedAt: now
  }
  await save('users', u)
  const locs: Location[] = [
    { id: 'loc_shop', name: 'المحل', kind: 'shop', active: true, sort: 1, createdAt: now, updatedAt: now },
    { id: 'loc_wh1', name: 'مخزن 1', kind: 'warehouse', active: true, sort: 2, createdAt: now, updatedAt: now }
  ]
  for (const l of locs) await save('locations', l)
  return u
}

// ===== الاشتراك =====
export function subscriptionState(s: StoreInfo | null): { blocked: boolean; daysLeft: number | null; reason: string } {
  if (!s || s.local) return { blocked: false, daysLeft: null, reason: '' }
  if (!s.active) return { blocked: true, daysLeft: null, reason: 'تم إيقاف اشتراك المحل' }
  if (!s.expiresAt) return { blocked: false, daysLeft: null, reason: '' }
  const t = todayId()
  const days = Math.round((Date.parse(s.expiresAt) - Date.parse(t)) / 86400000)
  if (days < 0) return { blocked: true, daysLeft: days, reason: 'انتهى اشتراك المحل بتاريخ ' + s.expiresAt }
  return { blocked: false, daysLeft: days, reason: '' }
}

// ===== الصلاحيات =====
export function isManager(u: User | null): boolean {
  return u?.role === 'manager'
}
