import { useEffect, useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AskDialog } from '@/components/AskDialog'
import { BoxOptions } from '@/components/BoxOptions'
import { PageView } from '@/components/PageView'
import { Sidebar } from '@/components/Sidebar'
import { StartScreen } from '@/components/StartScreen'
import { Toolbar } from '@/components/Toolbar'
import { ToolsPanel } from '@/components/ToolsPanel'
import { act, cancel, chooseImage, save, upload } from '@/lib/actions'
import { get, useStore } from '@/lib/store'

export default function App() {
  const doc = useStore(s => s.doc)
  const zoom = useStore(s => s.zoom)
  const [over, setOver] = useState(false)

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (get().ask) return
      if (e.key === 'Escape') return cancel()
      if (!(e.metaKey || e.ctrlKey)) return
      const key = e.key.toLowerCase()
      const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName ?? '')
      if (key === 's') { e.preventDefault(); save() }
      else if (key === 'f' && get().doc) { e.preventDefault(); const find = document.getElementById('find') as HTMLInputElement; find.focus(); find.select() }
      else if (key === 'z' && !typing) { e.preventDefault(); act({ action: e.shiftKey ? 'redo' : 'undo' }) }
    }
    // only files from outside: thumbnail drags carry no 'Files' type
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const dragover = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(true) } }
    const dragleave = () => setOver(false)
    const drop = (e: DragEvent) => {
      if (!files(e)) return
      e.preventDefault()
      setOver(false)
      const file = e.dataTransfer!.files[0]
      if (get().doc && file?.type.startsWith('image/')) chooseImage(file)
      else upload(file)
    }
    const leave = (e: BeforeUnloadEvent) => { if (get().dirty) e.preventDefault() }
    document.addEventListener('keydown', keys)
    document.addEventListener('dragover', dragover)
    document.addEventListener('dragleave', dragleave)
    document.addEventListener('drop', drop)
    addEventListener('beforeunload', leave)
    return () => {
      document.removeEventListener('keydown', keys)
      document.removeEventListener('dragover', dragover)
      document.removeEventListener('dragleave', dragleave)
      document.removeEventListener('drop', drop)
      removeEventListener('beforeunload', leave)
    }
  }, [])

  return (
    <TooltipProvider>
      <div className="relative flex h-screen flex-col text-[13px]">
        <Toolbar />
        <BoxOptions />
        <div className="flex min-h-0 flex-1">
          {doc && <Sidebar doc={doc} />}
          <main className="min-w-0 flex-1 overflow-auto bg-muted px-4 py-5">
            {doc
              ? doc.pages.map((p, i) => <PageView key={`${doc.id}-${i}`} info={p} index={i} count={doc.pages.length} docId={doc.id} version={doc.version} zoom={zoom} />)
              : <StartScreen over={over} />}
          </main>
          <ToolsPanel />
        </div>
      </div>
      <AskDialog />
      <Toaster position="bottom-center" />
    </TooltipProvider>
  )
}
