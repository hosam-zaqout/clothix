import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, todayId } from '../db/db'

// سجل النشاط: كل حركات الموظفين، مع فلترة حسب الشخص واليوم
export default function ActivityPage() {
  const [userId, setUserId] = useState('')
  const [day, setDay] = useState(todayId())
  const [onlyFlag, setOnlyFlag] = useState(false)
  const users = useLiveQuery(() => db().users.toArray(), []) || []
  const rows = useLiveQuery(async () => {
    const start = new Date(day + 'T00:00:00').getTime()
    const end = start + 86400000
    return db().activity.where('createdAt').between(start, end).reverse().toArray()
  }, [day]) || []

  const list = rows.filter((r) => (!userId || r.userId === userId) && (!onlyFlag || r.flag))

  return (
    <>
      <div className="page-title"><h1>📋 سجل النشاط</h1></div>
      <div className="row2">
        <div className="field">
          <label>الشخص</label>
          <select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">الكل</option>
            {users.filter((u) => !u.deleted).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        <div className="field"><label>اليوم</label><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>
      </div>
      <label className="toggle-row" style={{ marginBottom: 12, justifyContent: 'flex-start' }}>
        <input type="checkbox" checked={onlyFlag} onChange={(e) => setOnlyFlag(e.target.checked)} /> ⚠️ الحركات المهمة فقط
      </label>
      {list.length === 0 && <div className="empty">لا يوجد نشاط</div>}
      {list.map((r) => (
        <div key={r.id} className="tx">
          <div className="tx-top">
            <span className="tx-title">{r.flag ? '⚠️ ' : ''}{r.userName}</span>
            <span className="tx-time">{new Date(r.createdAt).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div className="tx-body">{r.text}</div>
        </div>
      ))}
    </>
  )
}
