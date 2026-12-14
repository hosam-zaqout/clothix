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
  supplierId?: string | null // آخر تاجر استلمنا منه
  consign?: boolean // بضاعة تصريف (أمانة) — ندفع للتاجر على المباع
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

// ===== المرحلة 3: البيع والزبائن والصندوق =====

// حساب مالي: صندوق كاش، بنك، محفظة، أو محفظة شخص (موظف/مدير)
export type AccountKind = 'cash' | 'bank' | 'wallet' | 'person'
export interface Account extends Base {
  name: string
  kind: AccountKind
  userId?: string // لمحفظة الشخص
  active: boolean
  sort?: number
}

// حركة مالية على حساب: + دخول، − خروج. رصيد الحساب = مجموع الحركات
export type MoneyKind = 'sale' | 'refund' | 'collect' | 'debt_out' | 'deposit' | 'withdraw' | 'transfer' | 'closing' | 'expense' | 'salary' | 'supplier' | 'void'
export interface MoneyTx extends Base {
  accountId: string
  amount: number
  kind: MoneyKind
  ref?: string
  customerId?: string
  payerName?: string
  payerPhone?: string
  note?: string
  createdBy: string
}

export interface Customer extends Base {
  name: string
  phone: string
  notes?: string
  createdBy?: string
}

// دفتر الزبون: موجب = عليه لنا (دين)، سالب = له عندنا (رصيد/سداد)
export type CustKind = 'sale_debt' | 'payment' | 'credit' | 'debt_cash' | 'debt_transfer' | 'opening' | 'adjust' | 'void'
export interface CustTx extends Base {
  customerId: string
  amount: number
  kind: CustKind
  ref?: string
  accountId?: string
  note?: string
  createdBy: string
}

export interface SaleLine {
  variantId: string
  productId: string
  code: string
  name: string
  label: string // المقاس/اللون
  qty: number // سالب = قطعة مرتجعة
  price: number // سعر القطعة الفعلي
  listPrice: number // سعر البيع الأصلي
  minPrice: number
  cost: number
}

export interface SalePayment {
  accountId: string
  amount: number // موجب = استلمنا، سالب = أرجعنا للزبون
  payerName?: string
  payerPhone?: string
}

export interface Sale extends Base {
  no: string
  kind: 'sale' | 'return' | 'exchange'
  locationId: string
  customerId?: string
  customerName?: string
  lines: SaleLine[]
  subtotal: number
  discount: number
  total: number // الصافي (سالب = لصالح الزبون)
  payments: SalePayment[]
  debt: number // ما صار ديناً على الزبون (سالب = رصيد له)
  note?: string
  flags?: string[] // تحت أقل سعر، تغيير سعر...
  createdBy: string
  returnOf?: string // معرّف فاتورة البيع الأصلية (للمرتجع/التبديل)
  voided?: boolean
  voidedBy?: string
  voidedAt?: number
}

export interface DayClose extends Base {
  day: string
  lines: { accountId: string; expected: number; actual: number }[]
  note?: string
  createdBy: string
}

// ===== المرحلة 4: التجار والفواتير =====
export interface Supplier extends Base {
  name: string
  phone?: string
  notes?: string
}

export interface PurchaseLine {
  variantId: string
  productId: string
  qty: number
  cost: number // سعر القطعة بالفاتورة
  unitCost: number // التكلفة الفعلية بعد توزيع النقل والخصم
}

// فاتورة شراء (بضاعة ملك) أو استلام تصريف (أمانة: ندفع بس على اللي انباع)
export interface Purchase extends Base {
  supplierId: string
  mode: 'purchase' | 'consign'
  invoiceNo?: string
  date: string
  locationId: string
  lines: PurchaseLine[]
  subtotal: number
  discount: number
  shipping: number
  total: number
  paid: number
  payAccountId?: string
  note?: string
  createdBy: string
  voided?: boolean
}

// مرتجع للتاجر
export interface SupplierReturn extends Base {
  supplierId: string
  mode: 'purchase' | 'consign'
  locationId: string
  lines: { variantId: string; productId: string; qty: number; cost: number }[]
  total: number
  note?: string
  createdBy: string
}

// دفتر التاجر: موجب = علينا للتاجر، سالب = دفعنا/رجّعنا
export interface SupTx extends Base {
  supplierId: string
  amount: number
  kind: 'purchase' | 'payment' | 'return' | 'opening' | 'adjust' | 'void'
  ref?: string
  accountId?: string
  note?: string
  createdBy: string
}

// ===== المرحلة 5: العمال والمصروفات =====
// حضور: معرّف ثابت att_<day>_<userId> فيوم واحد لكل عامل
export interface Attendance extends Base {
  day: string
  userId: string
  status: 'present' | 'half' | 'absent'
  wage: number // اليومية المستحقة لهاليوم (لقطة وقت التسجيل)
  note?: string
  createdBy: string
}

// دفتر العامل: موجب = إله علينا، سالب = أخذ
export interface WorkerTx extends Base {
  userId: string
  amount: number
  kind: 'advance' | 'payout' | 'wallet' | 'bonus' | 'deduct' | 'opening'
  accountId?: string
  ref?: string
  note?: string
  createdBy: string
}

export interface ExpenseCat extends Base {
  name: string
  sort?: number
}

export interface Expense extends Base {
  day: string
  categoryId: string
  amount: number
  accountId: string
  note?: string
  createdBy: string
}
