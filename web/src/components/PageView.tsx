import { memo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { RotateCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { act, cancel, confirm } from '@/lib/actions'
import { get, set, useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { PageInfo, Rect, Shape } from '@/types'
import { TextEditor } from './TextEditor'

const place = ([x0, y0, x1, y1]: Rect, zoom: number): CSSProperties =>
  ({ left: x0 * zoom, top: y0 * zoom, width: (x1 - x0) * zoom, height: (y1 - y0) * zoom })

/** Follows the pointer until it is released. */
function drag(move: (e: PointerEvent) => void, up: () => void, abort: () => void) {
  const stop = () => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', finish)
    removeEventListener('pointercancel', cancelled)
  }
  const finish = () => { stop(); up() }
  const cancelled = () => { stop(); abort() }
  addEventListener('pointermove', move)
  addEventListener('pointerup', finish)
  addEventListener('pointercancel', cancelled)
}

function ShapeView({ shape, page, zoom }: { shape: Shape; page: number; zoom: number }) {
  const [live, setLive] = useState<{ from: Rect; rect: Rect } | null>(null)
  const selected = useStore(s => s.picked?.page === page && s.picked.id === shape.id)
  const idle = useStore(s => s.mode === null)
  const rect = live && live.from === shape.box ? live.rect : shape.box

  const start = (resize: boolean) => (e: ReactPointerEvent) => {
    if (e.button !== 0 || !idle) return
    e.preventDefault()
    e.stopPropagation()
    const origin = [e.clientX, e.clientY]
    const [x0, y0, x1, y1] = shape.box
    let next = shape.box, moved = false
    drag(ev => {
      const dx = (ev.clientX - origin[0]) / zoom, dy = (ev.clientY - origin[1]) / zoom
      moved ||= Math.abs(dx) + Math.abs(dy) > 2
      if (resize) {
        const w = Math.max(10, x1 - x0 + dx)
        const h = shape.kind === 'image' ? w * (y1 - y0) / (x1 - x0) : Math.max(10, y1 - y0 + dy)
        next = [x0, y0, x0 + w, y0 + h]
      } else next = [x0 + dx, y0 + dy, x1 + dx, y1 + dy]
      setLive({ from: shape.box, rect: next })
    }, async () => {
      if (moved) {
        await act({ action: 'move', page, shape: shape.id, rect: next })
        setLive(null)
        return
      }
      const style = get().boxStyle
      set({
        target: null, picked: { page, id: shape.id },
        boxStyle: {
          color: shape.color ?? style.color, width: shape.color ? shape.width : 0,
          fillOn: !!shape.fill, fill: shape.fill ?? style.fill,
        },
      })
    }, () => setLive(null))
  }

  const handle = 'absolute z-20 -m-2 size-4 rounded-full border-2 border-white shadow ring-1 ring-black/30'
  const [x0, y0, x1, y1] = rect.map(v => v * zoom)
  return (
    <>
      <div
        className={cn('absolute', idle && (shape.kind === 'image' || shape.fill) ? 'cursor-move' : 'pointer-events-none',
          selected && 'outline-2 outline-offset-2 outline-indigo-500 outline-dashed')}
        style={place(rect, zoom)} onPointerDown={start(false)} onClick={e => e.stopPropagation()}
      />
      {idle && (
        <>
          <button className={cn(handle, 'cursor-move rounded-sm bg-indigo-500')} style={{ left: x0, top: y0 }} title="Drag to move" data-testid="shape-move" onPointerDown={start(false)} onClick={e => e.stopPropagation()} />
          <button className={cn(handle, 'cursor-pointer')} style={{ left: x1, top: y0, background: shape.fill ?? shape.color ?? '#6366f1' }} title="Select" data-testid="shape-select" onPointerDown={start(false)} onClick={e => e.stopPropagation()} />
          <button className={cn(handle, 'cursor-nwse-resize rounded-sm bg-indigo-500')} style={{ left: x1, top: y1 }} title="Drag to resize" data-testid="shape-resize" onPointerDown={start(true)} onClick={e => e.stopPropagation()} />
        </>
      )}
    </>
  )
}

export const PageView = memo(function PageView({ info, index, count, docId, version, zoom }:
  { info: PageInfo; index: number; count: number; docId: string; version: number; zoom: number }) {
  const mode = useStore(s => s.mode)
  const picture = useStore(s => s.picture)
  const target = useStore(s => (s.target?.page === index ? s.target : null))
  const marks = useStore(s => s.marks)
  const find = useStore(s => s.find)
  const matchCase = useStore(s => s.matchCase)
  const [ghost, setGhost] = useState<Rect | null>(null) // screen pixels
  const sheet = useRef<HTMLDivElement>(null)
  const drawing = mode === 'box' || mode === 'image' || mode === 'redact'
  const norm = (t: string) => (matchCase ? t : t.toLowerCase())
  const query = norm(find)

  const startShape = (e: ReactPointerEvent) => {
    if (!drawing || e.button !== 0) return
    e.preventDefault()
    const bounds = sheet.current!.getBoundingClientRect()
    const at = (ev: { clientX: number; clientY: number }) => [
      Math.min(Math.max(ev.clientX - bounds.left, 0), bounds.width),
      Math.min(Math.max(ev.clientY - bounds.top, 0), bounds.height)]
    const [sx, sy] = at(e)
    let rect: Rect = [sx, sy, sx, sy]
    const ratio = mode === 'image' && picture ? picture.height / picture.width : 0
    setGhost(rect)
    drag(ev => {
      const [x, y] = at(ev)
      let w = Math.abs(x - sx), h = Math.abs(y - sy)
      if (ratio) { if (w * ratio > h) h = w * ratio; else w = h / ratio } // keep the picture's proportions
      const left = x < sx ? sx - w : sx, top = y < sy ? sy - h : sy
      rect = [left, top, left + w, top + h]
      setGhost(rect)
    }, async () => {
      if (get().mode !== mode) return setGhost(null)
      if (rect[2] - rect[0] < 5 || rect[3] - rect[1] < 5) {
        if (mode !== 'image' || !picture) return setGhost(null)
        const w = Math.min(150, picture.width) * zoom
        rect = [sx, sy, sx + w, sy + w * ratio]
      }
      const area = rect.map(v => v / zoom)
      if (mode === 'image') await act({ action: 'image', page: index, rect: area, data: picture!.data })
      else if (mode === 'box') {
        const { color, width, fillOn, fill } = get().boxStyle
        await act({ action: 'box', page: index, rect: area, color, width, fill: fillOn ? fill : null })
      } else await act({ action: 'redact', areas: [{ page: index, rect: area }] })
      setGhost(null)
    }, () => setGhost(null))
  }

  const remove = async () => {
    if (await confirm(`Delete page ${index + 1}?`, 'Delete')) act({ action: 'deletePage', page: index })
  }

  return (
    <div id={'page-' + index} className="mx-auto mb-8 w-max scroll-mt-4">
      <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="mr-auto">Page {index + 1} of {count}</span>
        <Button variant="ghost" size="sm" data-testid={`page-${index}-rotate`} onClick={() => act({ action: 'rotatePage', page: index })}><RotateCw /> Rotate</Button>
        <Button variant="ghost" size="sm" data-testid={`page-${index}-delete`} disabled={count === 1} onClick={remove}><Trash2 /> Delete page</Button>
      </div>
      <div
        ref={sheet}
        data-testid={`page-${index}-sheet`}
        className={cn('relative rounded-sm bg-white shadow-lg ring-1 ring-black/5', (drawing || mode === 'text') && 'cursor-crosshair', drawing && 'touch-none select-none')}
        style={{ width: info.width * zoom, height: info.height * zoom }}
        onPointerDown={startShape}
        onClick={e => {
          if (mode !== 'text') return mode ? undefined : cancel()
          const r = e.currentTarget.getBoundingClientRect()
          set({ target: { page: index, x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }, picked: null })
        }}
      >
        <img loading="lazy" alt={`Page ${index + 1}`} className="pointer-events-none block size-full"
          src={`/page/${docId}/${index}?zoom=${zoom * (window.devicePixelRatio || 1)}&v=${version}`} />
        {info.boxes.map(shape => <ShapeView key={shape.id} shape={shape} page={index} zoom={zoom} />)}
        {marks.filter(m => m.page === index).map((m, i) => (
          <div key={i} data-mark className={cn('pointer-events-none absolute outline-2', m.kind === 'redact' ? 'bg-red-500/30 outline-red-500' : 'bg-green-500/25 outline-green-600')} style={place(m.box, zoom)} />
        ))}
        {info.fields.map(f => {
          const props = {
            key: `${version}-${f.id}`, title: f.name, style: place(f.box, zoom),
            className: 'absolute z-10 rounded-sm border border-indigo-500 bg-indigo-50 px-1 text-xs text-black',
            onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
          }
          const send = (value: string | boolean) => act({ action: 'field', page: index, field: f.id, value })
          if (f.type === 'choice') return (
            <select {...props} key={props.key} defaultValue={String(f.value ?? '')} onChange={e => send(e.target.value)}>
              {f.options?.map(o => <option key={o}>{o}</option>)}
            </select>
          )
          if (f.type === 'checkbox') return <input {...props} key={props.key} type="checkbox" defaultChecked={!!f.value} onChange={e => send(e.target.checked)} />
          return (
            <input {...props} key={props.key} type={f.type} defaultValue={String(f.value ?? '')}
              onBlur={e => e.target.value !== String(f.value ?? '') && send(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
          )
        })}
        {info.segments.map(seg => {
          const active = target?.seg?.id === seg.id
          const hit = !!query && norm(seg.text).includes(query)
          return (
            <div
              key={seg.id} data-key={`${index}-${seg.id}`} data-hit={hit || undefined} title="Click to edit"
              className={cn('absolute cursor-text rounded-sm hover:bg-indigo-500/10 hover:outline hover:outline-indigo-500',
                hit && 'bg-amber-300/40 outline-2 outline-amber-500', active && 'bg-indigo-500/20 outline-2 outline-indigo-500',
                mode && 'pointer-events-none')}
              style={place(seg.box, zoom)}
              onClick={e => { e.stopPropagation(); set({ target: { page: index, seg }, picked: null }) }}
            />
          )
        })}
        {ghost && (mode === 'image' && picture
          ? <img src={picture.url} alt="" className="pointer-events-none absolute border-2 border-dashed border-indigo-500 opacity-70" style={place(ghost, 1)} />
          : <div className="pointer-events-none absolute border-2 border-dashed border-indigo-500" style={place(ghost, 1)} />)}
        {target && <TextEditor key={target.seg ? `s${target.seg.id}` : `${target.x},${target.y}`} target={target} zoom={zoom} pageWidth={info.width * zoom} />}
      </div>
    </div>
  )
})
