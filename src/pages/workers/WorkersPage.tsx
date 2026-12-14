import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, todayId, round2 } from '../../db/db'
import { accountBalances, ensureAccounts } from '../../db/sales'
import { giveAdvance, payWorker, setAttendance, walletToSalary, workerAdjust, workerBalances, type WorkerBalance } from '../../db/workers'
import type { Attendance, User, WorkerTx } from '../../db/types'
import { useSession, isManager } from '../../store/session'
import { Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'

const isWorker = (u: User) => !u.deleted && u.active && (u.role === 'employee' || (u.dailyWage || 0) > 0)
const ST: Record<Attendance['status'], string> = { present: '✅ حاضر', half: '🌗 نص يوم', absent: '❌ غايب' }

export default function WorkersPage() {
  const user = useSession((s) => s.user)!
  const mgr = isManager(user)
  const [tab, setTab] = useState<'att' | 'pay'>('att')
  useEffect(() => { void ensureAccounts() }, [])
  if (!mgr) return <MyAccount u={user} />
  return (
    <>
      <div className="page-title"><h1>👷 العمال والرواتب</h1></div>
      <div className="tabbar">
        <button className={'tabbar-item' + (tab === 'att' ? ' active' : '')} onClick={() => setTab('att')}>📅 الحضور</button>
        <button className={'tabbar-item' + (tab === 'pay' ? ' active' : '')} onClick={() => setTab('pay')}>💵 الرواتب والسلف</button>
      </div>
      {tab === 'att' ? <AttendanceTab /> : <PayrollTab />}
    </>
  )
}

function AttendanceTab() {
  const [day, setDay] = useState(todayId())
  const users = (useLiveQuery(() => db().users.toArray(), []) || []).filter(isWorker)
  const att = useLiveQuery(() => db().attendance.where('day').equals(day).toArray(), [day]) || []
  const of = (id: string) => att.find((a) => a.userId === id && !a.deleted)
  const total = round2(att.filter((a) => !a.deleted).reduce((s, a) => s + a.wage, 0))
  return (
    <>
      <div className="page-title" style={{ marginBottom: 8 }}>
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', padding: 8, borderRadius: 10 }} />
        <span className="muted">يوميات اليوم: <b>{total} ₪</b></span>
      </div>
      {users.length === 0 && <div className="empty">ما في عمال — أضفهم من المستخدمين مع اليومية</div>}
      {users.map((u) => {
        const a = of(u.id)
        return (
          <div key={u.id} className="line">
            <div className="grow"><b>{u.name}</b><div className="muted" style={{ fontSize: '0.8rem' }}>يومية {u.dailyWage || 0} ₪{a ? ' · ' + ST[a.status] : ' · لم يسجل'}</div></div>
            <div className="seg" style={{ width: 'auto' }}>
              {(['present', 'half', 'absent'] as const).map((s) => (
                <button key={s} className={a?.status === s ? 'on' : ''} style={{ padding: '6px 10px' }} onClick={() => setAttendance(u, day, a?.status === s ? null : s)}>{ST[s].split(' ')[0]}</button>
              ))}
            </div>
          </div>
        )
      })}
      {users.length > 0 && (
        <button className="btn secondary sm" style={{ marginTop: 10 }} onClick={async () => { for (const u of users) if (!of(u.id)) await setAttendance(u, day, 'present'); toast.ok('سجلت الباقين حاضرين') }}>✅ الباقي كلهم حاضرين</button>
      )}
    </>
  )
}

function PayrollTab() {
  const users = (useLiveQuery(() => db().users.toArray(), []) || []).filter(isWorker)
  const bal = useLiveQuery(() => workerBalances(), []) || new Map<string, WorkerBalance>()
  const wallets = useLiveQuery(() => accountBalances(), []) || new Map()
  const [open, setOpen] = useState<User | null>(null)
  const total = round2(users.reduce((s, u) => s + Math.max(bal.get(u.id)?.balance || 0, 0), 0))
  const thursday = new Date().getDay() === 4
  return (
    <>
      <div className="card accent center" style={{ marginBottom: 12 }}>
        <div>{thursday ? '📅 اليوم الخميس — يوم الرواتب' : 'مستحق للعمال الآن'}</div>
        <div style={{ fontSize: '1.8rem', fontWeight: 900 }}>{total} ₪</div>
      </div>
      {users.map((u) => {
        const b = bal.get(u.id)
        const w = wallets.get('acc_u_' + u.id) || 0
        return (
          <div key={u.id} className="cust" onClick={() => setOpen(u)}>
            <div>
              <div className="name">{u.name}</div>
              <div className="meta">{b?.sinceDays || 0} يوم من آخر صرف{w > 0 ? ` · 👛 بمحفظته ${w} ₪` : ''}</div>
            </div>
            <div className={'bal ' + ((b?.balance || 0) >= 0 ? '' : 'neg')}>{b?.balance || 0} ₪<small>{(b?.balance || 0) >= 0 ? 'مستحق له' : 'عليه (سلف زيادة)'}</small></div>
          </div>
        )
      })}
      {open && <WorkerSheet u={open} b={bal.get(open.id)} wallet={wallets.get('acc_u_' + open.id) || 0} onClose={() => setOpen(null)} />}
    </>
  )
}

const TX: Record<WorkerTx['kind'], string> = { advance: '💸 سلفة', payout: '💵 صرف راتب', wallet: '👛 خصم تحويلات محفظته', bonus: '🎁 مكافأة', deduct: '➖ خصم', opening: '📌 رصيد افتتاحي' }

function Statement({ u }: { u: User }) {
  const att = (useLiveQuery(() => db().attendance.where('userId').equals(u.id).toArray(), [u.id]) || []).filter((a) => !a.deleted)
  const txs = (useLiveQuery(() => db().workerTx.where('userId').equals(u.id).toArray(), [u.id]) || []).filter((t) => !t.deleted)
  const rows = [
    ...att.map((a) => ({ t: new Date(a.day + 'T12:00:00').getTime(), txt: `${ST[a.status]} ${a.day}`, amt: a.wage, note: a.note })),
    ...txs.map((x) => ({ t: x.createdAt, txt: TX[x.kind], amt: x.amount, note: x.note }))
  ].sort((a, b) => b.t - a.t).slice(0, 60)
  return (
    <>
      <h3 style={{ margin: '10px 0 8px' }}>الحركات</h3>
      {rows.length === 0 && <div className="empty">لا يوجد</div>}
      {rows.map((r, i) => (
        <div key={i} className="tx">
          <div className="tx-top"><span className="tx-title">{r.txt}</span><b className={r.amt >= 0 ? 'pos' : 'neg'}>{r.amt > 0 ? '+' : ''}{r.amt} ₪</b></div>
          <div className="tx-body">{new Date(r.t).toLocaleDateString('ar')}{r.note ? ' · ' + r.note : ''}</div>
        </div>
      ))}
    </>
  )
}

function WorkerSheet({ u, b, wallet, onClose }: { u: User; b?: WorkerBalance; wallet: number; onClose: () => void }) {
  const accounts = (useLiveQuery(() => db().accounts.toArray(), []) || []).filter((a) => !a.deleted && a.active && a.kind !== 'person')
  const [act, setAct] = useState<'pay' | 'advance' | 'bonus' | 'deduct' | 'opening' | null>(null)
  const [amount, setAmount] = useState('')
  const [acc, setAcc] = useState('acc_cash')
  const [note, setNote] = useState('')
  const balance = b?.balance || 0

  async function submit() {
    const n = Number(amount)
    if (!n) return toast.err('أدخل المبلغ')
    if (act === 'pay') await payWorker(u, n, acc, note || undefined)
    else if (act === 'advance') await giveAdvance(u, n, acc, note || undefined)
    else if (act) await workerAdjust(u, n, act, note || undefined)
    toast.ok('تم')
    setAct(null); setAmount(''); setNote('')
    onClose()
  }

  return (
    <Sheet title={'👷 ' + u.name} onClose={onClose}>
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        <div className="kpi"><div className="kpi-label">مستحق له</div><div className={'kpi-value' + (balance < 0 ? ' neg' : ' pos')}>{balance} ₪</div></div>
        <div className="kpi"><div className="kpi-label">أيام من آخر صرف</div><div className="kpi-value">{b?.sinceDays || 0}</div></div>
        <div className="kpi"><div className="kpi-label">يومية</div><div className="kpi-value">{u.dailyWage || 0} ₪</div></div>
      </div>
      {wallet > 0 && (
        <div className="banner warn">
          👛 وصل على محفظة {u.name} تحويلات {wallet} ₪.
          <div className="btn-row" style={{ marginTop: 8, marginBottom: 0 }}>
            <button className="btn sm" onClick={async () => { await walletToSalary(u, wallet); toast.ok('انخصمت من راتبه') }}>اخصمها من راتبه</button>
          </div>
          <div className="muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>أو إذا حوّلها للمدير: من الصندوق ← تحويل بين الحسابات</div>
        </div>
      )}
      {!act ? (
        <div className="grid-menu" style={{ marginBottom: 8 }}>
          <div className="tile" onClick={() => { setAct('pay'); setAmount(balance > 0 ? String(balance) : '') }}><span className="ic">💵</span>صرف الراتب</div>
          <div className="tile" onClick={() => setAct('advance')}><span className="ic">💸</span>سلفة</div>
          <div className="tile" onClick={() => setAct('bonus')}><span className="ic">🎁</span>مكافأة</div>
          <div className="tile" onClick={() => setAct('deduct')}><span className="ic">➖</span>خصم</div>
          <div className="tile" onClick={() => setAct('opening')}><span className="ic">📌</span>رصيد افتتاحي</div>
        </div>
      ) : (
        <div className="card">
          <h3 style={{ marginBottom: 10 }}>{{ pay: '💵 صرف الراتب (السلف منخصمة)', advance: '💸 سلفة — تنخصم من الراتب', bonus: '🎁 مكافأة', deduct: '➖ خصم', opening: '📌 رصيد افتتاحي (موجب = إله)' }[act]}</h3>
          <div className="row2">
            <div className="field"><label>المبلغ ₪</label><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.-]/g, ''))} autoFocus /></div>
            {(act === 'pay' || act === 'advance') && <div className="field"><label>من حساب</label><select value={acc} onChange={(e) => setAcc(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>}
          </div>
          <div className="field"><label>ملاحظة</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div className="btn-row"><button className="btn" onClick={submit}>تسجيل</button><button className="btn ghost" onClick={() => setAct(null)}>إلغاء</button></div>
        </div>
      )}
      <Statement u={u} />
    </Sheet>
  )
}

// الموظف يشوف حسابه هو بس
function MyAccount({ u }: { u: User }) {
  const bal = useLiveQuery(() => workerBalances(), []) || new Map<string, WorkerBalance>()
  const b = bal.get(u.id)
  return (
    <>
      <div className="page-title"><h1>👷 حسابي</h1></div>
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        <div className="kpi"><div className="kpi-label">مستحق لي</div><div className="kpi-value pos">{b?.balance || 0} ₪</div></div>
        <div className="kpi"><div className="kpi-label">أيام من آخر صرف</div><div className="kpi-value">{b?.sinceDays || 0}</div></div>
      </div>
      <Statement u={u} />
    </>
  )
}
