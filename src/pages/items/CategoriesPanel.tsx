import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, save, uid } from '../../db/db'
import type { Category } from '../../db/types'
import { logActivity } from '../../db/activity'
import { toast } from '../../ui/toast'

// شجرة التصنيفات: قسم ← نوع (ويمكن مستويات أكثر)
export default function CategoriesPanel() {
  const cats = (useLiveQuery(() => db().categories.toArray(), []) || []).filter((c) => !c.deleted)
  const products = useLiveQuery(() => db().products.toArray(), []) || []
  const [name, setName] = useState('')

  async function add(parentId: string | null, n: string) {
    const nm = n.trim()
    if (!nm) return
    if (cats.some((c) => c.parentId === parentId && c.name === nm)) return toast.err('موجود مسبقاً')
    const now = Date.now()
    await save('categories', { id: 'cat_' + uid(), name: nm, parentId, sort: cats.length + 1, createdAt: now, updatedAt: now } as Category)
    await logActivity('cat.add', 'إضافة تصنيف: ' + nm)
  }

  async function rename(c: Category) {
    const nm = prompt('الاسم الجديد', c.name)?.trim()
    if (nm && nm !== c.name) await save('categories', { ...c, name: nm })
  }

  async function remove(c: Category) {
    if (cats.some((x) => x.parentId === c.id)) return toast.err('احذف الأنواع اللي تحته أولاً')
    if (products.some((p) => !p.deleted && p.categoryId === c.id)) return toast.err('في أصناف على هذا التصنيف')
    if (!confirm('حذف ' + c.name + '؟')) return
    await save('categories', { ...c, deleted: true })
  }

  const roots = cats.filter((c) => !c.parentId).sort((a, b) => a.name.localeCompare(b.name, 'ar'))
  return (
    <>
      <form style={{ display: 'flex', gap: 8, marginBottom: 14 }} onSubmit={(e) => { e.preventDefault(); void add(null, name); setName('') }}>
        <input className="search" style={{ marginBottom: 0 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="قسم جديد (مثلاً: بنطلونات، قمصان، بلايز)" />
        <button className="btn inline">إضافة</button>
      </form>
      {roots.length === 0 && <div className="empty">ابدأ بإضافة الأقسام، ثم أضف تحت كل قسم أنواعه</div>}
      {roots.map((c) => <Node key={c.id} c={c} depth={0} cats={cats} add={(p, n) => void add(p, n)} rename={rename} remove={remove} />)}
    </>
  )
}

function Node({ c, depth, cats, add, rename, remove }: { c: Category; depth: number; cats: Category[]; add: (p: string | null, n: string) => void; rename: (c: Category) => void; remove: (c: Category) => void }) {
  const [sub, setSub] = useState('')
  const kids = cats.filter((x) => x.parentId === c.id).sort((a, b) => a.name.localeCompare(b.name, 'ar'))
  return (
    <div style={{ marginInlineStart: depth * 18 }}>
      <div className="line">
        <div className="grow"><b>{depth === 0 ? '📁' : '└'} {c.name}</b></div>
        <button className="chip" onClick={() => rename(c)}>✏️</button>
        <button className="chip" onClick={() => remove(c)}>🗑️</button>
      </div>
      {kids.map((k) => <Node key={k.id} c={k} depth={depth + 1} cats={cats} add={add} rename={rename} remove={remove} />)}
      {depth < 2 && (
        <form style={{ display: 'flex', gap: 6, margin: '0 0 10px', marginInlineStart: 18 }} onSubmit={(e) => { e.preventDefault(); add(c.id, sub); setSub('') }}>
          <input className="search" style={{ marginBottom: 0, padding: '9px 12px' }} value={sub} onChange={(e) => setSub(e.target.value)} placeholder={`➕ نوع جديد تحت ${c.name} (مثلاً: كابوي)`} />
        </form>
      )}
    </div>
  )
}

