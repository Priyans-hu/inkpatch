import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { act, scrollToPage } from '@/lib/actions'
import { set, useStore } from '@/lib/store'
import type { Doc, Segment } from '@/types'

const PATTERNS: [string, RegExp][] = [
  ['Email', /[\w.+-]+@[\w-]+\.[\w.-]+/],
  ['Link', /(https?:\/\/|www\.|linkedin\.com|github\.com)\S+/i],
  ['Phone', /(\+?\d[\d ()-]{8,}\d)/],
  ['Date', /\b(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? ?\d{0,2},? ?\d{4})\b/i],
  ['Amount', /(₹|\$|€|£|Rs\.?|INR|USD)\s?\d[\d,]*(\.\d+)?/i],
]

function smartPicks(doc: Doc) {
  const found: { kind: string; label: string; page: number; seg: Segment }[] = []
  doc.pages.forEach((p, page) => p.segments.forEach(seg => {
    const hit = PATTERNS.find(([, re]) => re.test(seg.text))
    if (hit) found.push({ kind: hit[0], label: seg.text.match(hit[1])![0], page, seg })
  }))
  return found.slice(0, 40)
}

const heading = 'mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase'

export function Sidebar({ doc }: { doc: Doc }) {
  const find = useStore(s => s.find)
  const matchCase = useStore(s => s.matchCase)
  const [replace, setReplace] = useState('')
  const norm = (t: string) => (matchCase ? t : t.toLowerCase())
  const query = norm(find)
  const count = query ? doc.pages.reduce((n, p) => n + p.segments.reduce((m, s) => m + norm(s.text).split(query).length - 1, 0), 0) : 0

  useEffect(() => { // jump to the first match as the query changes
    if (find) document.querySelector('[data-hit]')?.scrollIntoView({ block: 'center' })
  }, [find, matchCase])

  const reorder = (from: number, to: number) => {
    if (from === to) return
    const order = doc.pages.map((_, i) => i)
    order.splice(to, 0, ...order.splice(from, 1))
    set({ marks: [] })
    act({ action: 'reorder', order })
  }

  return (
    <aside className="w-44 shrink-0 space-y-5 xl:w-64 overflow-auto border-r bg-card p-3">
      <section className="space-y-2">
        <h4 className={heading}>Find &amp; replace</h4>
        <Input id="find" data-testid="sidebar-find-input" placeholder="Find (⌘F)" value={find} onChange={e => set({ find: e.target.value })} />
        <Input data-testid="sidebar-replace-input" placeholder="Replace with" value={replace} onChange={e => setReplace(e.target.value)} />
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={matchCase} onChange={e => set({ matchCase: e.target.checked })} /> Match case</label>
          <Button variant="outline" size="sm" data-testid="sidebar-replace-all" onClick={() => act({ action: 'replaceAll', find, replace, matchCase })}>Replace all</Button>
        </div>
        {find && <p className="text-xs text-muted-foreground">{count} match{count === 1 ? '' : 'es'}</p>}
      </section>
      <section>
        <h4 className={heading}>Pages</h4>
        <div className="grid grid-cols-2 gap-2">
          {doc.pages.map((p, i) => (
            <button key={i} draggable data-testid={`thumb-${i}`} onClick={() => scrollToPage(i)}
              onDragStart={e => e.dataTransfer.setData('text/x-page', String(i))}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                const from = e.dataTransfer.getData('text/x-page')
                if (from === '') return
                e.preventDefault()
                e.stopPropagation()
                reorder(+from, i)
              }}
              className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border p-1.5 text-[11px] text-muted-foreground transition hover:border-indigo-500">
              <img loading="lazy" alt={`Page ${i + 1}`} className="w-full rounded-sm bg-white shadow" style={{ aspectRatio: p.width / p.height }} src={`/page/${doc.id}/${i}?zoom=0.3&v=${doc.version}`} />
              {i + 1}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h4 className={heading}>Smart picks</h4>
        {smartPicks(doc).map(f => (
          <button key={`${f.page}-${f.seg.id}`} className="mb-1 flex w-full cursor-pointer items-center gap-2 overflow-hidden rounded-md border px-2 py-1 text-left text-xs whitespace-nowrap hover:bg-muted"
            onClick={() => {
              document.querySelector(`[data-key="${f.page}-${f.seg.id}"]`)?.scrollIntoView({ block: 'center' })
              set({ mode: null, picked: null, target: { page: f.page, seg: f.seg } })
            }}>
            <Badge variant="secondary">{f.kind}</Badge>{f.label}
          </button>
        ))}
        {!smartPicks(doc).length && <p className="text-xs text-muted-foreground">Nothing detected</p>}
      </section>
    </aside>
  )
}
