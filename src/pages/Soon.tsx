import type { NavItem } from '../App'

export default function Soon({ item }: { item: NavItem }) {
  return (
    <div className="card center" style={{ marginTop: 30 }}>
      <div style={{ fontSize: '3rem' }}>{item.icon}</div>
      <h2 style={{ margin: '8px 0' }}>{item.label}</h2>
      <p className="muted">هذا القسم قيد البناء — {item.soon}</p>
    </div>
  )
}
