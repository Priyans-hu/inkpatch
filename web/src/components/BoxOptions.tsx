import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { act } from '@/lib/actions'
import { get, set, useStore, type State } from '@/lib/store'
import { NativeInput } from './NativeInput'

async function restyle(patch: Partial<State['boxStyle']>) {
  const style = { ...get().boxStyle, ...patch }
  set({ boxStyle: style })
  const { picked, doc } = get()
  if (!picked || !doc) return
  const { page, id } = picked
  if (doc.pages[page].boxes.find(b => b.id === id)?.kind !== 'box') return
  const { color, width, fillOn, fill } = style
  await act({ action: 'editBox', page, box: id, color, width, fill: fillOn ? fill : null })
  if (get().doc?.pages[page]?.boxes.some(b => b.id === id)) set({ picked: { page, id } })
}

export function BoxOptions() {
  const picked = useStore(s => s.picked)
  const mode = useStore(s => s.mode)
  const style = useStore(s => s.boxStyle)
  const image = useStore(s => !!s.picked && s.doc?.pages[s.picked.page]?.boxes.find(b => b.id === s.picked!.id)?.kind === 'image')
  if (!picked && mode !== 'box') return null
  return (
    <div className="absolute top-16 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-xl border bg-popover px-3 py-2 text-xs whitespace-nowrap text-muted-foreground shadow-lg">
      {!image && (
        <>
          Border
          <NativeInput type="color" data-testid="box-border-color" value={style.color} onCommit={color => restyle({ color, width: style.width || 1.5 })} />
          <NativeInput type="number" data-testid="box-border-width" min={0} max={20} step={0.5} title="Border thickness, 0 for none"
            className="h-8 w-16 rounded-md border bg-background px-2 text-foreground" value={style.width} onCommit={width => restyle({ width: +width })} />
          <label className="flex items-center gap-1"><input type="checkbox" data-testid="box-fill-toggle" checked={style.fillOn} onChange={e => restyle({ fillOn: e.target.checked })} /> Fill</label>
          <NativeInput type="color" data-testid="box-fill-color" value={style.fill} onCommit={fill => restyle({ fill, fillOn: true })} />
        </>
      )}
      {picked && (
        <Button variant="destructive" size="sm" data-testid="box-delete" onClick={() => act({ action: 'deleteBox', page: picked.page, box: picked.id })}>
          <Trash2 /> {image ? 'Delete image' : 'Delete box'}
        </Button>
      )}
    </div>
  )
}
