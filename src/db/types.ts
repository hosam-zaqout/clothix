// الحقول المشتركة لكل سجل مُزامَن
export interface Base {
  id: string
  createdAt: number
  updatedAt: number
  deleted?: boolean
}

export type Role = 'manager' | 'employee'

export interface User extends Base {
  name: string
  phone: string // يُخزَّن بصيغة موحّدة (أرقام فقط)
  passHash: string
  role: Role
  active: boolean
  dailyWage?: number // الأجر اليومي (للعمال)
  createdBy?: string
}

export type LocationKind = 'shop' | 'warehouse'

export interface Location extends Base {
  name: string
  kind: LocationKind
  active: boolean
  sort?: number
}

export interface Activity extends Base {
  userId: string
  userName: string
  action: string // رمز الحركة مثل user.add
  text: string // وصف مقروء
  flag?: boolean // حركة تستحق انتباه المدير
  ref?: string
}

export interface SettingRow extends Base {
  value: any
}

// معلومات المحل المحفوظة على الجهاز
export interface StoreInfo {
  id: string
  name: string
  key: string
  active: boolean
  expiresAt: string | null // YYYY-MM-DD
  checkedAt: number // آخر تحقق من السيرفر
  local?: boolean // محل محلي تجريبي (بدون سحابة)
}
