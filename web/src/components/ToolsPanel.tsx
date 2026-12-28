import { useState, type ReactNode } from 'react'
import { Droplet, Eraser, FileDiff, Files, Lock, PenLine, ScanText, ShieldCheck, X, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { act, confirm, pickFile, readBase64, saveFile, scrollToPage, setMode, tool } from '@/lib/actions'
import { set, useStore } from '@/lib/store'
import type { FileResult, Rect } from '@/types'
import { SignaturePad } from './SignaturePad'

const KINDS = [['email', 'Emails'], ['phone', 'Phones'], ['card', 'Card numbers'], ['aadhaar', 'Aadhaar'], ['pan', 'PAN']]
const note = 'text-xs leading-relaxed text-muted-foreground'
const label = 'text-[11px] font-semibold tracking-wider text-muted-foreground uppercase'
const SWATCHES = ['#ef4444', '#64748b', '#2563eb', '#111827']

interface Report { items: { key: string; label: string; found: string }[]; covered: number }
interface Matches { matches: { page: number; boxes: Rect[] }[] }
interface Comparison { pages: { page: number; changes: { was: string; now: string; boxes: Rect[] }[] }[] }

function Section({ name, title, hint, icon: Icon, children }: { name: string; title: string; hint: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <AccordionItem value={name} className="overflow-hidden rounded-xl border bg-background not-last:border-b data-[state=closed]:[&>[data-slot=accordion-content]]:hidden data-[state=open]:border-indigo-500/50 data-[state=open]:shadow-sm">
      <AccordionTrigger data-testid={`tools-${name}-open`} className="items-center rounded-none px-3 py-2.5 hover:bg-muted/60 hover:no-underline">
        <span className="flex min-w-0 items-center gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"><Icon className="size-4" /></span>
          <span className="min-w-0">
            <span className="block text-sm font-medium">{title}</span>
            <span className="block truncate text-xs font-normal text-muted-foreground">{hint}</span>
          </span>
        </span>
      </AccordionTrigger>
      {/* stays mounted so a signature or password half typed survives closing the section */}
      <AccordionContent forceMount className="h-auto space-y-3 border-t px-3 pt-3 pb-3">{children}</AccordionContent>
    </AccordionItem>
  )
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={on => onChange(on === true)} />
      <span>{children}</span>
    </label>
  )
}

export function ToolsPanel() {
  const open = useStore(s => s.toolsOpen)
  const doc = useStore(s => s.doc)
  const [kinds, setKinds] = useState<string[]>([])
  const [redactText, setRedactText] = useState('')
  const [found, setFound] = useState<{ id: string; version: number; count: number } | null>(null)
  const [report, setReport] = useState<(Report & { id: string; version: number }) | null>(null)
  const [drop, setDrop] = useState<string[]>([])
  const [pages, setPages] = useState('')
  const [wm, setWm] = useState({ text: '', color: '#ef4444', opacity: '0.2' })
  const [comparison, setComparison] = useState<{ id: string; pages: Comparison['pages'] } | null>(null)
  const [level, setLevel] = useState('medium')
  const [password, setPassword] = useState('')
  // results belong to the file and version they were made from
  const fresh = report && report.id === doc?.id && report.version === doc.version ? report : null
  const redactCount = found && found.id === doc?.id && found.version === doc.version ? found.count : null
  const diff = comparison && comparison.id === doc?.id ? comparison.pages : null

  const preview = async () => {
    const result = await tool<Matches>('matches', { kinds, text: redactText })
    if (!result || !doc) return
    const next = result.matches.flatMap(m => m.boxes.map(box => ({ page: m.page, box, kind: 'redact' as const })))
    set({ marks: next })
    setFound({ id: doc.id, version: doc.version, count: next.length })
    requestAnimationFrame(() => document.querySelector('[data-mark]')?.scrollIntoView({ block: 'center' }))
  }
  const redactAll = async () => {
    if (!(await confirm('Permanently remove every match from saved copies?', 'Redact'))) return
    set({ marks: [] })
    setFound(null)
    await act({ action: 'redact', kinds, text: redactText })
  }
  const scan = async () => {
    const found = await tool<Report>('privacy')
    if (!found || !doc) return
    setReport({ ...found, id: doc.id, version: doc.version })
    setDrop(found.items.filter(i => i.key !== 'hidden').map(i => i.key))
  }
  const compare = () => pickFile('.pdf', async ([file]) => {
    const result = file && (await tool<Comparison>('compare', { data: await readBase64(file) }))
    if (!result || !doc) return
    set({ marks: result.pages.flatMap(p => p.changes.flatMap(c => c.boxes.map(box => ({ page: p.page, box, kind: 'diff' as const })))) })
    setFound(null)
    setComparison({ id: doc.id, pages: result.pages })
  })
  const merge = () => pickFile('.pdf', async files => {
    for (const file of files) await act({ action: 'merge', data: await readBase64(file) })
  }, true)
  const download = async (name: string, payload?: object) => saveFile(await tool<FileResult>(name, payload))

  return (
    <aside hidden={!open} className="w-64 shrink-0 overflow-auto border-l bg-card xl:w-80">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-card px-3 py-2">
        <h3 className="text-sm font-semibold">Tools</h3>
        <Button variant="ghost" size="icon-sm" aria-label="Close tools" data-testid="tools-panel-close" onClick={() => set({ toolsOpen: false })}><X /></Button>
      </div>
      <Accordion type="single" collapsible defaultValue="redact" className="space-y-2 p-3">
        <Section name="redact" title="Redact" hint="Remove text for good" icon={Eraser}>
          <p className={label}>Find automatically</p>
          <div className="grid grid-cols-2 gap-2">
            {KINDS.map(([kind, text]) => (
              <Check key={kind} checked={kinds.includes(kind)} onChange={on => setKinds(on ? [...kinds, kind] : kinds.filter(k => k !== kind))}>{text}</Check>
            ))}
          </div>
          <Input placeholder="Or any word or number" data-testid="redact-text-input" value={redactText} onChange={e => setRedactText(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" data-testid="redact-preview" onClick={preview}>Preview</Button>
            <Button variant="destructive" data-testid="redact-all" onClick={redactAll}>Redact all</Button>
          </div>
          {redactCount !== null && <p className={note}>{redactCount ? `${redactCount} place(s) marked in red` : 'Nothing matched'}</p>}
          <Button variant="ghost" className="w-full border-dashed border-border" data-testid="redact-area" onClick={() => setMode('redact')}>Draw over an area instead</Button>
        </Section>
        <Section name="privacy" title="Privacy check" hint="Hidden data in the file" icon={ShieldCheck}>
          <Button variant="outline" className="w-full" data-testid="privacy-scan" onClick={scan}>Scan this PDF</Button>
          {fresh && (
            <>
              {fresh.items.map(i => (
                <Check key={i.key} checked={drop.includes(i.key)} onChange={on => setDrop(on ? [...drop, i.key] : drop.filter(k => k !== i.key))}>
                  <b className="block font-medium">{i.label}</b><span className={note + ' break-all'}>{i.found}</span>
                </Check>
              ))}
              {!!fresh.covered && <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">{fresh.covered} characters sit under filled shapes and can still be copied. Redact them.</p>}
              {fresh.items.length
                ? <Button className="w-full" data-testid="privacy-remove" onClick={() => act({ action: 'sanitize', keys: drop })}>Remove selected</Button>
                : !fresh.covered && <p className={note}>Nothing hidden found</p>}
            </>
          )}
        </Section>
        <Section name="pages" title="Pages" hint="Merge or pull out pages" icon={Files}>
          <Button variant="outline" className="w-full" data-testid="pages-merge" onClick={merge}>Add PDFs to the end</Button>
          <p className={label}>Pull out pages</p>
          <div className="flex gap-2">
            <Input placeholder="e.g. 1-3,5" data-testid="pages-extract-input" value={pages} onChange={e => setPages(e.target.value)} />
            <Button variant="outline" data-testid="pages-extract" onClick={() => download('extract', { pages })}>Download</Button>
          </div>
          <p className={note}>To reorder, drag the thumbnails on the left.</p>
        </Section>
        <Section name="sign" title="Sign" hint="Draw or type a signature" icon={PenLine}><SignaturePad /></Section>
        <Section name="watermark" title="Watermark" hint="Stamp every page" icon={Droplet}>
          <Input placeholder="DRAFT, COPY, CONFIDENTIAL" data-testid="watermark-text-input" value={wm.text} onChange={e => setWm({ ...wm, text: e.target.value })} />
          <div className="flex items-center gap-2">
            {SWATCHES.map(color => (
              <button key={color} type="button" aria-label={`Colour ${color}`} style={{ background: color }} onClick={() => setWm({ ...wm, color })}
                className={'size-6 cursor-pointer rounded-full border' + (wm.color === color ? ' ring-2 ring-indigo-500 ring-offset-2 ring-offset-background' : '')} />
            ))}
            <input type="color" title="Other colour" className="ml-auto h-8 w-9 cursor-pointer rounded-md border bg-background p-0.5" value={wm.color} onChange={e => setWm({ ...wm, color: e.target.value })} />
          </div>
          <div className="flex items-center gap-3">
            <span className={note}>Strength</span>
            <Slider min={0.05} max={0.8} step={0.05} value={[+wm.opacity]} onValueChange={([v]) => setWm({ ...wm, opacity: String(v) })} />
            <span className="w-8 text-right text-xs tabular-nums">{Math.round(+wm.opacity * 100)}%</span>
          </div>
          <Button variant="outline" className="w-full" data-testid="watermark-add" onClick={() => act({ action: 'watermark', ...wm })}>Add to every page</Button>
        </Section>
        <Section name="data" title="Scans and data" hint="OCR and tables" icon={ScanText}>
          <Button variant="outline" className="w-full" data-testid="ocr-run" onClick={() => { toast('Reading pages, this can take a minute the first time'); act({ action: 'ocr' }) }}>Make scanned pages searchable</Button>
          <Button variant="outline" className="w-full" data-testid="tables-csv" onClick={() => download('tables')}>Export tables to CSV</Button>
        </Section>
        <Section name="compare" title="Compare" hint="See what changed" icon={FileDiff}>
          <Button variant="outline" className="w-full" data-testid="compare-pick" onClick={compare}>Compare with another PDF</Button>
          {diff?.flatMap(p => p.changes.map((c, i) => (
            <button key={`${p.page}-${i}`} className="block w-full cursor-pointer rounded-lg border px-2 py-1.5 text-left text-xs hover:bg-muted" onClick={() => scrollToPage(p.page)}>
              <span className="mr-2 font-medium">p{p.page + 1}</span>
              <span className="text-muted-foreground line-through">{c.was || '(nothing)'}</span> → {c.now || '(removed)'}
            </button>
          )))}
          {diff && (diff.some(p => p.changes.length)
            ? <Button variant="ghost" className="w-full" data-testid="compare-clear" onClick={() => { set({ marks: [] }); setComparison(null) }}>Clear highlights</Button>
            : <p className={note}>No text differences</p>)}
        </Section>
        <Section name="export" title="Compress and protect" hint="Smaller or password locked" icon={Lock}>
          <p className={label}>Compress</p>
          <Select value={level} onValueChange={setLevel}>
            <SelectTrigger className="w-full" data-testid="compress-level-select"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="medium">Good quality</SelectItem>
              <SelectItem value="small">Smallest file</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" className="w-full" data-testid="compress-download" onClick={() => download('compress', { level })}>Download compressed</Button>
          <p className={label}>Password</p>
          <Input type="password" placeholder="At least 4 characters" autoComplete="new-password" data-testid="protect-password-input" value={password} onChange={e => setPassword(e.target.value)} />
          <Button variant="outline" className="w-full" data-testid="protect-download" onClick={async () => { await download('protect', { password }); setPassword('') }}>Download with password</Button>
        </Section>
      </Accordion>
    </aside>
  )
}
