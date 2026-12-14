import { create } from 'zustand'
import { useEffect } from 'react'

interface ToastState {
  msg: string | null
  kind: 'ok' | 'err' | 'info'
  show: (msg: string, kind?: 'ok' | 'err' | 'info') => void
  hide: () => void
}

export const useToast = create<ToastState>((set) => ({
  msg: null,
  kind: 'info',
  show: (msg, kind = 'info') => set({ msg, kind }),
  hide: () => set({ msg: null })
}))

export function Toaster() {
  const { msg, kind, hide } = useToast()
  useEffect(() => {
    if (!msg) return
    const t = setTimeout(hide, 2600)
    return () => clearTimeout(t)
  }, [msg, hide])
  if (!msg) return null
  return <div className={`toast ${kind}`}>{msg}</div>
}

export const toast = {
  ok: (m: string) => useToast.getState().show(m, 'ok'),
  err: (m: string) => useToast.getState().show(m, 'err'),
  info: (m: string) => useToast.getState().show(m, 'info')
}
