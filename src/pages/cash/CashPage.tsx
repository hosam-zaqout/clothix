import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, save, uid, todayId, round2 } from '../../db/db'
import { accountBalances, ensureAccounts, moveMoney, depositWithdraw, closeDay } from '../../db/sales'
import type { Account, AccountKind, MoneyTx } from '../../db/types'
import { Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'

const KIND_ICON: Record<AccountKind, string> = { cash: '💵', bank: '🏦', wallet: '📱', person: '👤' }
const TX_TXT: Record<MoneyTx['kind'], string> = {
  sale: 'بيع', refund: 'إرجاع لزبون', collect: 'سداد زبون', debt_out: 'دين لزبون', deposit: 'إيداع', withdraw: 'سحب',
  transfer: 'تحويل بين الحسابات', closing: 'فرق إقفال', expense: 'مصروف', salary: 'رواتب', supplier: 'دفعة تاجر', void: 'إلغاء فاتورة'
}

// الصندوق والحسابات (للمدير)
export default function CashPage() {
  const accounts = (useLiveQuery(() => db().accounts.toArray(), []) || []).filter((a) => !a.deleted).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99))
  const balances = useLiveQuery(() => accountBalances(), []) || new Map()
  const [day, setDay] = useState(todayId())
  const [sheet, setSheet] = useState<'transfer' | 'dw' | 'close' | 'add' | null>(null)
  const [acc, setAcc] = useState<Account | null>(null)
  useEffect(() => { void ensureAccounts() }, [])

  const txs = useLiveQuery(async () => {
    const start = new Date(day + 'T00:00:00').getTime()
    return db().moneyTx.where('createdAt').between(start, start + 86400000).reverse().toArray()
  }, [day]) || []
  const users = useLiveQuery(() => db().users.toArray(), []) || []
  const live = txs.filter((t) => !t.deleted && (!acc || t.accountId === acc.id))
  const inSum = round2(live.filter((t) => t.amount > 0 && t.kind !== 'transfer').reduce((s, t) => s + t.amount, 0))
  const outSum = round2(live.filter((t) => t.amount < 0 && t.kind !== 'transfer').reduce((s, t) => s - t.amount, 0))
  const total = round2(accounts.filter((a) => a.active).reduce((s, a) => s + (balances.get(a.id) || 0), 0))
  const name = (id: string) => accounts.find((a) => a.id === id)?.name || id

  return (
    <>
      <div className="page-title">
        <h1>💰 الصندوق والحسابات</h1>
        <button className="btn inline secondary" onClick={() => setSheet('add')}>➕ حساب</button>
      </div>
      <div className="card accent center" style={{ marginBottom: 12 }}>
        <div>مجموع المال بكل الحسابات</div>
        <div style={{ fontSize: '1.8rem', fontWeight: 900 }}>{total} ₪</div>
      </div>
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        {accounts.filter((a) => a.active || (balances.get(a.id) || 0) !== 0).map((a) => (
          <div key={a.id} className="kpi" style={{ cursor: 'pointer', outline: acc?.id === a.id ? '2px solid var(--accent)' : undefined }} onClick={() => setAcc(acc?.id === a.id ? null : a)}>
            <div className="kpi-label">{KIND_ICON[a.kind]} {a.name}</div>
            <div className={'kpi-value' + ((balances.get(a.id) || 0) < 0 ? ' neg' : '')}>{balances.get(a.id) || 0} ₪</div>
          </div>
        ))}
      </div>
      <div className="grid-menu" style={{ marginBottom: 14 }}>
        <div className="tile" onClick={() => setSheet('transfer')}><span className="ic">🔁</span>تحويل بين الحسابات</div>
        <div className="tile" onClick={() => setSheet('dw')}><span className="ic">➕➖</span>إيداع / سحب</div>
        <div className="tile" onClick={() => setSheet('close')}><span className="ic">🔒</span>إقفال اليوم</div>
      </div>

      <div className="page-title" style={{ marginBottom: 8 }}>
        <h3>حركات {acc ? acc.name : 'كل الحسابات'}</h3>
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', padding: 8, borderRadius: 10 }} />
      </div>
      <div className="stats" style={{ marginBottom: 10 }}>
        <span className="stat">داخل: <b className="pos">{inSum} ₪</b></span>
        <span className="stat">خارج: <b className="neg">{outSum} ₪</b></span>
      </div>
      {live.length === 0 && <div className="empty">لا يوجد حركات</div>}
      {live.map((t) => (
        <div key={t.id} className="tx">
          <div className="tx-top">
            <span className="tx-title">{TX_TXT[t.kind]} · {name(t.accountId)}</span>
            <b className={t.amount >= 0 ? 'pos' : 'neg'}>{t.amount > 0 ? '+' : ''}{t.amount} ₪</b>
          </div>
          <div className="tx-body">
            {new Date(t.createdAt).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })} · {users.find((u) => u.id === t.createdBy)?.name || ''}
            {t.payerName ? ` · المحوِّل: ${t.payerName}${t.payerPhone ? ' ' + t.payerPhone : ''}` : ''}{t.note ? ' · ' + t.note : ''}
          </div>
        </div>
      ))}

      {sheet === 'transfer' && <TransferSheet accounts={accounts} balances={balances} onClose={() => setSheet(null)} />}
      {sheet === 'dw' && <DWSheet accounts={accounts} onClose={() => setSheet(null)} />}
      {sheet === 'close' && <CloseSheet accounts={accounts} balances={balances} onClose={() => setSheet(null)} />}
      {sheet === 'add' && <AddAccount count={accounts.length} onClose={() => setSheet(null)} />}
    </>
  )
}

function TransferSheet({ accounts, balances, onClose }: { accounts: Account[]; balances: Map<string, number>; onClose: () => void }) {
  // افتراضياً: من أي محفظة شخص فيها مال إلى الصندوق (حالة "الموظف حوّل للمدير")
  const firstPerson = accounts.find((a) => a.kind === 'person' && (balances.get(a.id) || 0) > 0)
  const [from, setFrom] = useState(firstPerson?.id || accounts[0]?.id || '')
  const [to, setTo] = useState('acc_cash')
  const [amount, setAmount] = useState(firstPerson ? String(balances.get(firstPerson.id)) : '')
  const [note, setNote] = useState('')
  async function submit() {
    const n = Number(amount)
    if (!(n > 0)) return toast.err('أدخل المبلغ')
    if (from === to) return toast.err('اختر حسابين مختلفين')
    await moveMoney(from, to, n, note || undefined)
    toast.ok('تم التحويل')
    onClose()
  }
  return (
    <Sheet title="🔁 تحويل بين الحسابات" onClose={onClose}>
      <div className="row2">
        <div className="field"><label>من</label><select value={from} onChange={(e) => setFrom(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({balances.get(a.id) || 0})</option>)}</select></div>
        <div className="field"><label>إلى</label><select value={to} onChange={(e) => setTo(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      </div>
      <div className="field"><label>المبلغ ₪</label><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></div>
      <div className="field"><label>ملاحظة</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلاً: الموظف حوّل المبلغ للمدير" /></div>
      <button className="btn" onClick={submit}>تحويل</button>
    </Sheet>
  )
}

function DWSheet({ accounts, onClose }: { accounts: Account[]; onClose: () => void }) {
  const [acc, setAcc] = useState('acc_cash')
  const [dir, setDir] = useState<1 | -1>(1)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  async function submit() {
    const n = Number(amount)
    if (!(n > 0)) return toast.err('أدخل المبلغ')
    if (!note.trim()) return toast.err('اكتب السبب')
    await depositWithdraw(acc, dir * n, note.trim())
    toast.ok('تم')
    onClose()
  }
  return (
    <Sheet title="إيداع / سحب" onClose={onClose}>
      <div className="seg" style={{ marginBottom: 12 }}>
        <button className={dir === 1 ? 'on' : ''} onClick={() => setDir(1)}>➕ إيداع (رأس مال / إضافة)</button>
        <button className={dir === -1 ? 'on' : ''} onClick={() => setDir(-1)}>➖ سحب (للمالك)</button>
      </div>
      <div className="row2">
        <div className="field"><label>الحساب</label><select value={acc} onChange={(e) => setAcc(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <div className="field"><label>المبلغ ₪</label><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></div>
      </div>
      <div className="field"><label>السبب</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <button className="btn" onClick={submit}>تسجيل</button>
    </Sheet>
  )
}

function CloseSheet({ accounts, balances, onClose }: { accounts: Account[]; balances: Map<string, number>; onClose: () => void }) {
  const list = accounts.filter((a) => a.active && a.kind !== 'person')
  const [vals, setVals] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  async function submit() {
    const lines = list.map((a) => ({ accountId: a.id, expected: balances.get(a.id) || 0, actual: vals[a.id] === undefined || vals[a.id] === '' ? balances.get(a.id) || 0 : Number(vals[a.id]) }))
    await closeDay(todayId(), lines, note || undefined)
    toast.ok('تم إقفال اليوم')
    onClose()
  }
  return (
    <Sheet title="🔒 إقفال اليوم — مطابقة الحسابات" onClose={onClose}>
      <p className="muted" style={{ marginBottom: 10 }}>عدّ الكاش وشوف رصيد كل حساب بالتطبيق، واكتب الموجود فعلياً. الفاضي = مطابق.</p>
      <table className="qty-grid" style={{ marginBottom: 12 }}>
        <thead><tr><th>الحساب</th><th>بالنظام</th><th>الفعلي</th><th>الفرق</th></tr></thead>
        <tbody>
          {list.map((a) => {
            const exp = balances.get(a.id) || 0
            const v = vals[a.id]
            const d = v === undefined || v === '' ? 0 : round2(Number(v) - exp)
            return (
              <tr key={a.id}>
                <td style={{ textAlign: 'right' }}>{a.name}</td>
                <td>{exp}</td>
                <td><input inputMode="decimal" value={v ?? ''} placeholder={String(exp)} onChange={(e) => setVals({ ...vals, [a.id]: e.target.value.replace(/[^\d.-]/g, '') })} /></td>
                <td className={d < 0 ? 'neg' : d > 0 ? 'pos' : 'zero'}>{d}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="field"><label>ملاحظة</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <button className="btn" onClick={submit}>تأكيد الإقفال</button>
    </Sheet>
  )
}

function AddAccount({ count, onClose }: { count: number; onClose: () => void }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<AccountKind>('wallet')
  async function submit() {
    if (!name.trim()) return toast.err('أدخل الاسم')
    await save('accounts', { id: 'acc_' + uid(), name: name.trim(), kind, active: true, sort: count + 1, createdAt: Date.now(), updatedAt: 0 } as Account)
    toast.ok('تمت الإضافة')
    onClose()
  }
  return (
    <Sheet title="حساب جديد" onClose={onClose}>
      <div className="field"><label>الاسم</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً: بنك القدس" /></div>
      <div className="seg" style={{ marginBottom: 12 }}>
        <button className={kind === 'bank' ? 'on' : ''} onClick={() => setKind('bank')}>🏦 بنك</button>
        <button className={kind === 'wallet' ? 'on' : ''} onClick={() => setKind('wallet')}>📱 محفظة</button>
        <button className={kind === 'cash' ? 'on' : ''} onClick={() => setKind('cash')}>💵 كاش</button>
      </div>
      <button className="btn" onClick={submit}>إضافة</button>
    </Sheet>
  )
}
