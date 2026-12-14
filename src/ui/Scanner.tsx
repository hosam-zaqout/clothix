import { useEffect, useRef, useState } from 'react'
import { BarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'

// ملف القارئ محلي (يعمل بدون نت) بدل تحميله من الإنترنت
prepareZXingModule({
  overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) }
})

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code'] as any[]

// قارئ الباركود بكاميرا الجوال
export function CameraScanner({ onCode, onClose, continuous }: { onCode: (code: string) => void; onClose: () => void; continuous?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const [err, setErr] = useState('')
  const [last, setLast] = useState('')

  useEffect(() => {
    let stream: MediaStream | null = null
    let stop = false
    let lastCode = ''
    let lastAt = 0
    const detector = new BarcodeDetector({ formats: FORMATS })
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false })
        if (stop) return
        video.current!.srcObject = stream
        await video.current!.play()
        const loop = async () => {
          if (stop) return
          try {
            const res = await detector.detect(video.current!)
            const code = res[0]?.rawValue
            const now = Date.now()
            // منع تكرار نفس الكود خلال ثانيتين
            if (code && (code !== lastCode || now - lastAt > 2000)) {
              lastCode = code
              lastAt = now
              navigator.vibrate?.(80)
              setLast(code)
              onCode(code)
              if (!continuous) return onClose()
            }
          } catch {}
          setTimeout(loop, 180)
        }
        loop()
      } catch (e: any) {
        setErr(e?.name === 'NotAllowedError' ? 'اسمح للتطبيق باستخدام الكاميرا من إعدادات المتصفح' : 'تعذّر فتح الكاميرا: ' + (e?.message || e))
      }
    })()
    return () => {
      stop = true
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  return (
    <div className="overlay" style={{ alignItems: 'center' }} onClick={onClose}>
      <div className="scanner" onClick={(e) => e.stopPropagation()}>
        {err ? <div className="banner err">{err}</div> : <video ref={video} playsInline muted />}
        <div className="scan-frame" />
        <div className="scanner-bar">
          <span className="muted">{last ? '✅ ' + last : 'وجّه الكاميرا على الباركود'}</span>
          <button className="btn inline secondary sm" onClick={onClose}>إغلاق</button>
        </div>
      </div>
    </div>
  )
}

// حقل بحث يدعم قارئ USB (يكتب الكود ثم Enter) + زر الكاميرا
export function ScanInput({
  onCode, value, onChange, placeholder, continuous, autoFocus
}: {
  onCode: (code: string) => void
  value?: string
  onChange?: (v: string) => void
  placeholder?: string
  continuous?: boolean
  autoFocus?: boolean
}) {
  const [inner, setInner] = useState('')
  const [cam, setCam] = useState(false)
  const v = value ?? inner
  const set = onChange ?? setInner
  return (
    <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
      <input
        className="search"
        style={{ marginBottom: 0 }}
        autoFocus={autoFocus}
        value={v}
        placeholder={placeholder || '🔍 ابحث بالاسم أو الرمز أو امسح الباركود'}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && v.trim()) {
            e.preventDefault()
            onCode(v.trim())
            if (value === undefined) setInner('')
          }
        }}
      />
      <button className="chip" style={{ fontSize: '1.3rem' }} onClick={() => setCam(true)} title="مسح بالكاميرا">📷</button>
      {cam && <CameraScanner continuous={continuous} onCode={onCode} onClose={() => setCam(false)} />}
    </div>
  )
}
