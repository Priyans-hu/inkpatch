import { useEffect, useRef, useState } from 'react'
import { Bold, Italic } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Toggle } from '@/components/ui/toggle'
import { act, cancel } from '@/lib/actions'
import type { Target } from '@/types'

const WIDTH = 360

export function TextEditor({ target, zoom, pageWidth }: { target: Target; zoom: number; pageWidth: number }) {
  const seg = target.seg
  const [text, setText] = useState(seg?.text ?? '')
  const [size, setSize] = useState(String(seg ? +seg.size.toFixed(1) : 12))
  const [color, setColor] = useState(seg?.color ?? '#000000')
  const [bold, setBold] = useState(!!seg?.bold)
  const [italic, setItalic] = useState(!!seg?.italic)
  const area = useRef<HTMLTextAreaElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    area.current!.focus({ preventScroll: true })
    area.current!.select()
    panel.current!.scrollIntoView({ block: 'nearest' })
  }, [])

  const apply = (value: string) => {
    const style = { size: +size, color, bold, italic }
    if (target.seg === undefined) return act({ action: 'add', page: target.page, x: target.x, y: target.y, text: value, ...style })
    const s = target.seg
    const next = value.replace(/\n/g, ' ')
    const sameSize = style.size === +s.size.toFixed(1)
    if (next === s.text && color === s.color && sameSize && bold === s.bold && italic === s.italic) return cancel()
    if (sameSize) style.size = s.size
    return act({ action: 'edit', page: target.page, segment: s.id, oldText: s.text, text: next, ...style })
  }

  const x = seg ? seg.box[0] * zoom : target.x! * zoom
  const y = seg ? seg.box[3] * zoom : target.y! * zoom
  return (
    <div
      ref={panel} data-testid="text-editor" style={{ left: Math.max(0, Math.min(x, pageWidth - WIDTH)), top: y + 8, width: WIDTH }}
      className="absolute z-30 cursor-default space-y-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-2xl"
      onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
    >
      <Textarea ref={area} data-testid="text-editor-input" rows={2} value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); apply(text) } }} />
      <div className="flex items-center gap-1.5">
        <Input type="number" min={3} max={200} step={0.5} title="Font size" className="w-20" value={size} onChange={e => setSize(e.target.value)} />
        <input type="color" title="Colour" className="h-8 w-9 cursor-pointer rounded-md border bg-background p-0.5" value={color} onChange={e => setColor(e.target.value)} />
        <Toggle variant="outline" size="sm" aria-label="Bold" pressed={bold} onPressedChange={setBold}><Bold /></Toggle>
        <Toggle variant="outline" size="sm" aria-label="Italic" pressed={italic} onPressedChange={setItalic}><Italic /></Toggle>
        <span className="truncate text-xs text-muted-foreground">{seg?.font}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" data-testid="text-editor-apply" onClick={() => apply(text)}>Apply ⏎</Button>
        {seg && (
          <>
            <Button size="sm" variant="outline" data-testid="text-editor-highlight" onClick={() => act({ action: 'highlight', page: target.page, segment: seg.id, oldText: seg.text })}>Highlight</Button>
            <Button size="sm" variant="outline" data-testid="text-editor-redact" title="Permanently remove this text" onClick={() => act({ action: 'redact', areas: [{ page: target.page, rect: seg.box, line: true }] })}>Redact</Button>
            <Button size="sm" variant="outline" data-testid="text-editor-delete" onClick={() => apply('')}>Delete</Button>
          </>
        )}
        <Button size="sm" variant="ghost" data-testid="text-editor-cancel" onClick={cancel}>Cancel</Button>
      </div>
    </div>
  )
}
