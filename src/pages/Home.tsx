import { useSession, isManager } from '../store/session'
import { go, type NavItem } from '../App'
import { SyncBadge } from '../ui/SyncBadge'

export default function Home({ items }: { items: NavItem[] }) {
  const { user, store } = useSession()
  const h = new Date().getHours()
  const hello = h < 12 ? 'صباح الخير' : 'مساء الخير'
  return (
    <>
      <div className="page-title">
        <div>
          <h1>{hello}، {user!.name} 👋</h1>
          <div className="muted">{store!.name} · {isManager(user) ? 'مدير' : 'موظف'}</div>
        </div>
      </div>
      <div style={{ marginBottom: 14 }}><SyncBadge /></div>
      <div className="grid-menu">
        {items.filter((n) => n.id !== 'home').map((n) => (
          <div key={n.id} className={'tile' + (n.soon ? ' disabled' : '')} onClick={() => go(n.id)}>
            <span className="ic">{n.icon}</span>
            {n.label}
            {n.soon && <span className="soon">قريباً — {n.soon}</span>}
          </div>
        ))}
      </div>
    </>
  )
}
