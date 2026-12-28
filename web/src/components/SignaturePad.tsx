import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { setMode } from '@/lib/actions'
import { get, set } from '@/lib/store'

const KEY = 'signature'
const INK = { strokeStyle: '#14204a', fillStyle: '#14204a', lineWidth: 3, lineCap: 'round', lineJoin: 'round' } as const

/** Crop to the ink so the placed box fits the signature. */
function trimmed(pad: HTMLCanvasElement) {
  const { data, width, height } = pad.getContext('2d')!.getImageData(0, 0, pad.width, pad.height)
  let x0 = width, y0 = height, x1 = 0, y1 = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!data[(y * width + x) * 4 + 3]) continue
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  const out = Object.assign(document.createElement('canvas'), { width: x1 - x0 + 9, height: y1 - y0 + 9 })
  out.getContext('2d')!.drawImage(pad, x0 - 4, y0 - 4, out.width, out.height, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}

function place(url: string) {
  const img = new Image()
  img.onload = () => {
    if (!get().doc) return toast('Open a PDF first')
    set({ picture: { url, data: url.split(',')[1], width: img.width / 3, height: img.height / 3 } })
    setMode('image')
  }
  img.src = url
}

export function SignaturePad() {
  const pad = useRef<HTMLCanvasElement>(null)
  const inked = useRef(false)
  const [name, setName] = useState('')
  const [keep, setKeep] = useState(false)
  const [stored, setStored] = useState(() => localStorage.getItem(KEY))

  const ink = () => Object.assign(pad.current!.getContext('2d')!, INK)
  const point = (e: ReactPointerEvent): [number, number] => {
    const c = pad.current!, r = c.getBoundingClientRect()
    return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]
  }
  const clear = () => { ink().clearRect(0, 0, pad.current!.width, pad.current!.height); inked.current = false }
  const type = (value: string) => {
    setName(value)
    clear()
    const ctx = ink()
    ctx.font = 'italic 56px "Snell Roundhand", cursive'
    ctx.fillText(value, 16, 90, pad.current!.width - 32)
    inked.current = !!value
  }
  const use = () => {
    if (!inked.current) return toast('Draw or type a signature first')
    const url = trimmed(pad.current!)
    if (keep) { localStorage.setItem(KEY, url); setStored(url) }
    place(url)
  }

  return (
    <div className="space-y-2">
      <canvas ref={pad} width={780} height={300} data-testid="signature-pad"
        className="aspect-[2.6] w-full cursor-crosshair touch-none rounded-lg border-2 border-dashed border-muted-foreground/40 bg-white"
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); const ctx = ink(); ctx.beginPath(); ctx.moveTo(...point(e)) }}
        onPointerMove={e => { if (e.buttons !== 1) return; const ctx = ink(); ctx.lineTo(...point(e)); ctx.stroke(); inked.current = true }} />
      <Input placeholder="Or type your name" data-testid="signature-name-input" value={name} onChange={e => type(e.target.value)} />
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={keep} onChange={e => setKeep(e.target.checked)} /> Remember in this browser</label>
      <div className="grid grid-cols-2 gap-2">
        <Button data-testid="signature-place" onClick={use}>Place signature</Button>
        <Button variant="outline" data-testid="signature-clear" onClick={() => { clear(); setName('') }}>Clear</Button>
        {stored && (
          <>
            <Button variant="outline" data-testid="signature-use-saved" onClick={() => place(stored)}>Use saved</Button>
            <Button variant="ghost" data-testid="signature-forget" onClick={() => { localStorage.removeItem(KEY); setStored(null) }}>Forget saved</Button>
          </>
        )}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">Form fields in a PDF can be filled directly on the page.</p>
    </div>
  )
}
