import { useEffect, useState } from 'react'
import { useSession, subscriptionState, isManager } from './store/session'
import { Toaster } from './ui/toast'
import { SyncBadge } from './ui/SyncBadge'
import Login from './pages/Login'
import Home from './pages/Home'
import UsersPage from './pages/UsersPage'
import LocationsPage from './pages/LocationsPage'
import ActivityPage from './pages/ActivityPage'
import MorePage from './pages/MorePage'
import Soon from './pages/Soon'
import ItemsPage from './pages/items/ItemsPage'
import SellPage from './pages/sell/SellPage'
import CustomersPage from './pages/customers/CustomersPage'
import CashPage from './pages/cash/CashPage'
import SuppliersPage from './pages/suppliers/SuppliersPage'
import { dailyDriveBackup } from './backup/drive'
import ReportsPage from './pages/reports/ReportsPage'
import WorkersPage from './pages/workers/WorkersPage'
import ExpensesPage from './pages/expenses/ExpensesPage'

export interface NavItem {
  id: string
  label: string
  icon: string
  manager?: boolean // للمدير فقط
  soon?: string // المرحلة القادمة
  mobile?: boolean // يظهر بالشريط السفلي على الجوال
}

export const NAV: NavItem[] = [
  { id: 'home', label: 'الرئيسية', icon: '🏠', mobile: true },
  { id: 'sell', label: 'البيع', icon: '🛒', mobile: true },
  { id: 'items', label: 'الأصناف والمخزون', icon: '👕', mobile: true },
  { id: 'customers', label: 'الزبائن والديون', icon: '🧾' },
  { id: 'suppliers', label: 'التجار والفواتير', icon: '🚚', manager: true },
  { id: 'workers', label: 'العمال والرواتب', icon: '👷' },
  { id: 'expenses', label: 'المصروفات', icon: '💸', manager: true },
  { id: 'cash', label: 'الصندوق والحسابات', icon: '💰', manager: true },
  { id: 'reports', label: 'التقارير', icon: '📊', manager: true },
  { id: 'users', label: 'المستخدمون', icon: '👥', manager: true },
  { id: 'locations', label: 'المحلات والمخازن', icon: '🏬', manager: true },
  { id: 'activity', label: 'سجل النشاط', icon: '📋', manager: true },
  { id: 'more', label: 'المزيد', icon: '⚙️', mobile: true }
]

function readRoute(): string {
  return window.location.hash.replace(/^#\/?/, '') || 'home'
}

export function go(id: string) {
  window.location.hash = '/' + id
}

export default function App() {
  const { ready, store, user, isDev, init } = useSession()
  const [route, setRoute] = useState(readRoute())

  useEffect(() => {
    void init()
    const h = () => setRoute(readRoute())
    window.addEventListener('hashchange', h)
    return () => window.removeEventListener('hashchange', h)
  }, [init])

  // نسخة درايف يومية للمدير (بعد ما يفتح البرنامج بشوي)
  useEffect(() => {
    if (!store || !isManager(user) || isDev) return
    const t = setTimeout(() => void dailyDriveBackup(), 8000)
    return () => clearTimeout(t)
  }, [store?.id, user?.id])

  useEffect(() => {
    document.title = store ? `${store.name} — Clothix` : 'كلوثكس Clothix'
  }, [store])

  if (!ready) return <div className="empty">...</div>
  if (!store || !user) return (<><Login /><Toaster /></>)

  const sub = subscriptionState(store)
  const items = NAV.filter((n) => !n.manager || isManager(user))
  const current = items.find((n) => n.id === route) || items[0]

  let page
  if (sub.blocked && !isDev) page = <Blocked reason={sub.reason} />
  else if (current.soon) page = <Soon item={current} />
  else if (current.id === 'home') page = <Home items={items} />
  else if (current.id === 'items') page = <ItemsPage />
  else if (current.id === 'sell') page = <SellPage />
  else if (current.id === 'customers') page = <CustomersPage />
  else if (current.id === 'cash') page = <CashPage />
  else if (current.id === 'suppliers') page = <SuppliersPage />
  else if (current.id === 'workers') page = <WorkersPage />
  else if (current.id === 'expenses') page = <ExpensesPage />
  else if (current.id === 'reports') page = <ReportsPage />
  else if (current.id === 'users') page = <UsersPage />
  else if (current.id === 'locations') page = <LocationsPage />
  else if (current.id === 'activity') page = <ActivityPage />
  else page = <MorePage items={items} />

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">👕 Clothix</div>
        <div className="store-name">{store.name}</div>
        {items.map((n) => (
          <button key={n.id} className={'nav-item' + (n.id === current.id ? ' active' : '')} onClick={() => go(n.id)}>
            <span>{n.icon}</span>
            <span>{n.label}</span>
            {n.soon && <span className="soon">قريباً</span>}
          </button>
        ))}
        <div style={{ padding: '14px 10px' }}>
          <SyncBadge />
        </div>
      </aside>
      <div className="main">
        {isDev && <div className="dev-banner">🛠️ دخول المطوّر — {store.name}</div>}
        {store.local && <div className="dev-banner" style={{ background: '#475569' }}>💻 محل محلي تجريبي (بدون سحابة)</div>}
        <div className="app">
          {!sub.blocked && sub.daysLeft !== null && sub.daysLeft <= 7 && (
            <div className="banner warn">⏳ اشتراك المحل ينتهي خلال {sub.daysLeft} يوم — تواصل مع المطوّر للتجديد</div>
          )}
          {page}
        </div>
      </div>
      <nav className="bottom-nav">
        {items.filter((n) => n.mobile).map((n) => (
          <button key={n.id} className={n.id === current.id ? 'active' : ''} onClick={() => go(n.id)}>
            <span className="ic">{n.icon}</span>
            {n.label.split(' ')[0]}
          </button>
        ))}
      </nav>
      <Toaster />
    </div>
  )
}

function Blocked({ reason }: { reason: string }) {
  const { logout } = useSession()
  return (
    <div className="card center" style={{ marginTop: 40 }}>
      <h2 style={{ marginBottom: 10 }}>🔒 التطبيق موقوف</h2>
      <p className="muted" style={{ marginBottom: 16 }}>{reason}. بياناتك محفوظة، تواصل مع المطوّر لتجديد الاشتراك.</p>
      <button className="btn secondary" onClick={logout}>تسجيل الخروج</button>
    </div>
  )
}
