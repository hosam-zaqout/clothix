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

// ===== المرحلة 2: الأصناف والمخزون =====

// تصنيف حر بمستويين أو أكثر: قسم (parentId = null) ← نوع
export interface Category extends Base {
  name: string
  parentId: string | null
  sort?: number
}

// الموديل: السعر واحد للموديل كله
export interface Product extends Base {
  code: string // رمز يدوي فريد
  name: string
  categoryId: string | null // آخر مستوى (النوع) أو القسم
  supplierId?: string | null // التاجر (المرحلة 4)
  cost: number // سعر الشراء — للمدير فقط
  price: number // سعر البيع
  minPrice: number // أقل سعر بيع (تنبيه فقط)
  lowStock?: number // تنبيه عند نقص الكمية الإجمالية
  active: boolean
  notes?: string
}

// المتغيّر: مقاس × لون (باركود اختياري لكل متغيّر)
export interface Variant extends Base {
  productId: string
  size: string
  color: string
  barcode?: string
}

export type MoveKind =
  | 'opening' // رصيد افتتاحي / إدخال يدوي
  | 'adjust' // تصحيح يدوي
  | 'count' // فرق جرد
  | 'transfer' // تحويل بين المواقع
  | 'sale'
  | 'return'
  | 'purchase'
  | 'supplier_return'
  | 'damage'

// دفتر المخزون: الكمية بأي موقع = مجموع الحركات
export interface StockMove extends Base {
  variantId: string
  productId: string
  locationId: string
  qty: number // موجب = دخول، سالب = خروج
  kind: MoveKind
  ref?: string // معرّف التحويل/الجرد/الفاتورة
  note?: string
  createdBy: string
}

export interface Transfer extends Base {
  fromId: string
  toId: string
  lines: { variantId: string; productId: string; qty: number }[]
  note?: string
  createdBy: string
}

export interface StockCount extends Base {
  locationId: string
  lines: { variantId: string; productId: string; expected: number; counted: number }[]
  scope: 'all' | 'partial' // جرد كامل للموقع أو للأصناف الممسوحة فقط
  createdBy: string
}
