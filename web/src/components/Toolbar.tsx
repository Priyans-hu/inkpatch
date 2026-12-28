import type { ReactNode } from 'react'
import { Download, FileText, FolderOpen, ImageIcon, Minus, PanelRight, Plus, Redo2, Save, Square, Type, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { act, cancel, chooseImage, download, openPdf, pickFile, save, setMode } from '@/lib/actions'
import { get, set, useStore } from '@/lib/store'
import type { Mode } from '@/types'

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

const toggle = (mode: Mode) => (get().mode === mode ? cancel() : setMode(mode))
const zoomBy = (step: number) => set({ zoom: Math.min(3, Math.max(0.6, +(get().zoom + step).toFixed(1))), target: null })

export function Toolbar() {
  const doc = useStore(s => s.doc)
  const mode = useStore(s => s.mode)
  const zoom = useStore(s => s.zoom)
  const dirty = useStore(s => s.dirty)
  const toolsOpen = useStore(s => s.toolsOpen)
  const variant = (on: boolean) => (on ? 'default' : 'ghost')
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-3">
      <div className="mr-2 flex items-center gap-2 text-[15px] font-semibold">
        <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-purple-500 text-white"><FileText className="size-4" /></span>
        <span className="hidden xl:inline">inkpatch</span>
      </div>
      <Button variant="ghost" data-testid="toolbar-open" aria-label="Open" title="Open" onClick={openPdf}><FolderOpen /><span className="hidden xl:inline">Open</span></Button>
      <Tip label="Undo (⌘Z)"><Button variant="ghost" size="icon" aria-label="Undo" data-testid="toolbar-undo" disabled={!doc?.canUndo} onClick={() => act({ action: 'undo' })}><Undo2 /></Button></Tip>
      <Tip label="Redo (⌘⇧Z)"><Button variant="ghost" size="icon" aria-label="Redo" data-testid="toolbar-redo" disabled={!doc?.canRedo} onClick={() => act({ action: 'redo' })}><Redo2 /></Button></Tip>
      <Separator orientation="vertical" className="!h-6 !self-center" />
      <Button variant={variant(mode === 'text')} data-testid="toolbar-text" aria-label="Text" title="Text" disabled={!doc} onClick={() => toggle('text')}><Type /><span className="hidden xl:inline">Text</span></Button>
      <Button variant={variant(mode === 'box')} data-testid="toolbar-box" aria-label="Box" title="Box" disabled={!doc} onClick={() => toggle('box')}><Square /><span className="hidden xl:inline">Box</span></Button>
      <Button variant={variant(mode === 'image')} data-testid="toolbar-image" aria-label="Image" title="Image" disabled={!doc}
        onClick={() => (mode === 'image' ? cancel() : pickFile('image/*', files => chooseImage(files[0])))}><ImageIcon /><span className="hidden xl:inline">Image</span></Button>
      <Separator orientation="vertical" className="!h-6 !self-center" />
      <Button variant="ghost" size="icon" aria-label="Zoom out" data-testid="toolbar-zoom-out" onClick={() => zoomBy(-0.2)}><Minus /></Button>
      <span className="w-11 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
      <Button variant="ghost" size="icon" aria-label="Zoom in" data-testid="toolbar-zoom-in" onClick={() => zoomBy(0.2)}><Plus /></Button>
      <span className="ml-auto hidden max-w-60 truncate text-xs text-muted-foreground lg:inline">{doc ? doc.name + (dirty ? ' •' : '') : ''}</span>
      <Button variant={toolsOpen ? 'secondary' : 'ghost'} className="ml-auto lg:ml-0" data-testid="toolbar-tools" aria-label="Tools" title="Tools" onClick={() => set({ toolsOpen: !toolsOpen })}><PanelRight /><span className="hidden xl:inline">Tools</span></Button>
      <Tip label="Save a new copy (⌘S)"><Button variant="outline" data-testid="toolbar-save" aria-label="Save" title="Save" disabled={!doc} onClick={save}><Save /><span className="hidden xl:inline">Save</span></Button></Tip>
      <Button data-testid="toolbar-download" aria-label="Download" title="Download" disabled={!doc} onClick={download}><Download /><span className="hidden xl:inline">Download</span></Button>
    </header>
  )
}
