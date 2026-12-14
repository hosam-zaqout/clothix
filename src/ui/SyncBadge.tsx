import { useSync, syncNow } from '../sync/engine'

const LABEL: Record<string, [string, string]> = {
  off: ['#64748b', 'محلي فقط'],
  idle: ['#4caf7d', 'متزامن'],
  syncing: ['#38bdf8', 'جاري المزامنة...'],
  offline: ['#eab308', 'بدون نت — محفوظ على الجهاز'],
  error: ['#e56a5a', 'خطأ بالمزامنة']
}

export function SyncBadge() {
  const { status, pending, error } = useSync()
  const [color, text] = LABEL[status]
  return (
    <button className="chip" onClick={() => void syncNow()} title={error || ''} style={{ fontSize: '0.8rem' }}>
      <span className="sync-dot" style={{ background: color }} />
      {text}
      {pending > 0 && status !== 'off' && <span className="muted">({pending} بانتظار الرفع)</span>}
    </button>
  )
}
