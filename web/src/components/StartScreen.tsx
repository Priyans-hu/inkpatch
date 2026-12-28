import { FolderOpen, ImageIcon, Search, Type } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { openPdf } from '@/lib/actions'
import { cn } from '@/lib/utils'

const FEATURES = [
  [Type, 'Edit text', 'Click any line and type'],
  [Search, 'Find & replace', 'Across every page'],
  [ImageIcon, 'Boxes & images', 'Drag to place them'],
] as const

export function StartScreen({ over }: { over: boolean }) {
  return (
    <div className={cn('mx-auto mt-[6vh] max-w-2xl rounded-3xl border-2 border-dashed bg-card px-8 py-12 text-center shadow-sm transition', over && 'border-indigo-500 bg-indigo-500/10')}>
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-500 text-white"><FolderOpen /></span>
      <h2 className="mt-5 text-xl font-semibold">Drop a PDF to start editing</h2>
      <p className="text-sm text-muted-foreground">Everything stays on this machine.</p>
      <Button size="lg" className="mt-4" data-testid="start-choose-file" onClick={openPdf}><FolderOpen /> Choose from computer</Button>
      <div className="mt-6 grid grid-cols-3 gap-3 text-left">
        {FEATURES.map(([Icon, title, text]) => (
          <div key={title} className="rounded-xl bg-muted p-3">
            <Icon className="mb-2 size-4 text-indigo-500" />
            <b className="block text-sm">{title}</b>
            <span className="text-xs text-muted-foreground">{text}</span>
          </div>
        ))}
      </div>
      <p className="mt-5 text-xs text-muted-foreground">⌘S save · ⌘Z undo · ⌘F find · Esc cancel</p>
    </div>
  )
}
