import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { SaleLine } from '../../db/types'

// سلة البيع (مشتركة بين شاشة البيع والفواتير لعمل مرتجع من فاتورة)
export interface CartCustomer { id?: string; name: string; phone: string }

interface Cart {
  lines: SaleLine[]
  discount: number
  customer: CartCustomer | null
  fromInvoice?: string
  fromId?: string
  add: (l: SaleLine) => void
  setLine: (i: number, p: Partial<SaleLine>) => void
  remove: (i: number) => void
  setDiscount: (n: number) => void
  setCustomer: (c: CartCustomer | null) => void
  load: (lines: SaleLine[], customer: CartCustomer | null, fromInvoice?: string, fromId?: string) => void
  clear: () => void
}

export const useCart = create<Cart>()(persist((set) => ({
  lines: [],
  discount: 0,
  customer: null,
  add: (l) =>
    set((s) => {
      // نفس القطعة ونفس الاتجاه (بيع/مرتجع) ونفس السعر → نزيد الكمية
      const i = s.lines.findIndex((x) => x.variantId === l.variantId && Math.sign(x.qty) === Math.sign(l.qty) && x.price === l.price)
      if (i >= 0) return { lines: s.lines.map((x, j) => (j === i ? { ...x, qty: x.qty + l.qty } : x)) }
      return { lines: [...s.lines, l] }
    }),
  setLine: (i, p) => set((s) => ({ lines: s.lines.map((x, j) => (j === i ? { ...x, ...p } : x)) })),
  remove: (i) => set((s) => ({ lines: s.lines.filter((_, j) => j !== i) })),
  setDiscount: (discount) => set({ discount }),
  setCustomer: (customer) => set({ customer }),
  load: (lines, customer, fromInvoice, fromId) => set({ lines, customer, discount: 0, fromInvoice, fromId }),
  clear: () => set({ lines: [], discount: 0, customer: null, fromInvoice: undefined, fromId: undefined })
}), { name: 'clothix_cart', storage: createJSONStorage(() => sessionStorage) }))
