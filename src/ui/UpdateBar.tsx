import { registerSW } from 'virtual:pwa-register'

// التحديثات التلقائية: نفحص كل 30 دقيقة وكل ما يرجع المستخدم للتطبيق — مهم لأيقونة
// الشاشة الرئيسية لأن الجوال بيخلّي التطبيق معلّق بالخلفية بدون ما يفحص.
// لما ينزل تحديث الصفحة بتتحدث لحالها، والفاتورة المفتوحة محفوظة (sessionStorage).
export function initUpdates() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return
  registerSW({
    immediate: true,
    onRegisteredSW(_url, r) {
      if (!r) return
      const check = () => { if (navigator.onLine) void r.update().catch(() => {}) }
      setInterval(check, 30 * 60 * 1000)
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
    }
  })
}
