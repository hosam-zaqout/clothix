import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// إعداد Supabase وقت البناء (Vercel env). publishable key فقط.
const URL: string = import.meta.env.VITE_SUPABASE_URL || ''
const KEY: string = import.meta.env.VITE_SUPABASE_KEY || ''

export const cloudConfigured = !!URL && !!KEY

let client: SupabaseClient | null = null
export function sb(): SupabaseClient {
  if (!cloudConfigured) throw new Error('السحابة غير مُعدّة')
  if (!client) client = createClient(URL, KEY, { auth: { persistSession: false } })
  return client
}

// ترجمة أخطاء السيرفر لرسائل مفهومة
export function cloudError(e: any): string {
  const m = String(e?.message || e || '')
  if (m.includes('bad_login')) return 'رقم الجوال أو كلمة السر غير صحيحة'
  if (m.includes('store_inactive')) return 'اشتراك المحل منتهي أو موقوف'
  if (m.includes('store_auth')) return 'بيانات المحل غير صالحة — سجّل الدخول من جديد'
  if (m.includes('dev_auth')) return 'رمز المطوّر غير صحيح'
  if (m.toLowerCase().includes('failed to fetch') || m.toLowerCase().includes('network')) return 'لا يوجد اتصال بالإنترنت'
  return m
}

export async function rpc<T = any>(fn: string, args: Record<string, any>): Promise<T> {
  const { data, error } = await sb().rpc(fn, args)
  if (error) throw new Error(cloudError(error))
  return data as T
}
