import { toast } from 'sonner'
import type { Doc, FileResult, Mode } from '@/types'
import { get, set } from './store'

async function post<T>(url: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'X-Editor': '1', ...headers }, body })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error)
  return json
}
const fail = (e: unknown) => { toast.error(e instanceof Error ? e.message : String(e)) }

export const ask = (title: string, options: { body?: string; password?: boolean; confirm?: string } = {}) =>
  new Promise<string | null>(resolve => set({ ask: { title, ...options, done: value => { set({ ask: null }); resolve(value) } } }))
export const confirm = async (title: string, confirmLabel: string, body?: string) =>
  (await ask(title, { confirm: confirmLabel, body })) !== null

/** Leaves whatever is being placed or edited. */
export const cancel = () => set({ mode: null, target: null, picked: null })
export function setMode(mode: Mode) {
  set({ mode, target: null, picked: null })
  if (mode === 'text') toast('Click anywhere on a page to place text')
  if (mode === 'box') toast('Drag on a page to draw a box')
  if (mode === 'redact') toast('Drag over what to remove')
  if (mode === 'image') toast('Drag on a page to size the image, or click to drop it')
}

export async function upload(file: File | undefined, password?: string): Promise<void> {
  if (!file) return
  if (get().dirty && !password && !(await confirm('Discard unsaved changes?', 'Discard'))) return
  try {
    const headers: Record<string, string> = password ? { 'X-Password': encodeURIComponent(password) } : {}
    const json = await post<Doc & { needsPassword?: boolean }>('/upload?name=' + encodeURIComponent(file.name), file, headers)
    if (json.needsPassword) {
      const next = await ask(password ? 'Wrong password, try again' : 'This PDF is password protected', { password: true, confirm: 'Unlock' })
      if (next) await upload(file, next)
      return
    }
    cancel()
    set({ doc: json, dirty: false, marks: [], find: '' })
    if (password) toast('Unlocked. The saved copy will not have a password.')
    else if (!json.pages.some(p => p.segments.length)) toast('Scanned PDF: no text layer to edit. You can still add text.')
  } catch (e) { fail(e) }
}

let busy = false
export async function act(payload: Record<string, unknown>) {
  const { doc } = get()
  if (!doc || busy) return
  busy = true
  try {
    const next = await post<Doc>('/action/' + doc.id, JSON.stringify(payload))
    // segment and shape ids are not stable across edits, so nothing stays selected
    set({ doc: next, dirty: true, mode: null, target: null, picked: null })
    if (next.message) toast(next.message)
  } catch (e) { fail(e) }
  busy = false
}

export async function tool<T>(name: string, payload: object = {}): Promise<T | null> {
  const { doc } = get()
  if (!doc) { toast('Open a PDF first'); return null }
  try {
    return await post<T>(`/tool/${doc.id}/${name}`, JSON.stringify(payload))
  } catch (e) { fail(e); return null }
}

function clickLink(href: string, name: string) { // no page navigation, so no "Leave site?" prompt
  const a = document.createElement('a')
  a.href = href
  a.download = name
  a.click()
}

export function saveFile(result: FileResult | null) {
  if (!result) return
  const bytes = Uint8Array.from(atob(result.data), c => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: result.mime }))
  clickLink(url, result.name)
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  if (result.note) toast(result.note)
}

export async function save() {
  const { doc } = get()
  if (!doc) return
  try {
    const { path } = await post<{ path: string }>('/save/' + doc.id)
    set({ dirty: false })
    toast.success('Saved to ' + path)
  } catch (e) { fail(e) }
}

export function download() {
  const { doc } = get()
  if (!doc) return
  clickLink('/download/' + doc.id, '')
  set({ dirty: false })
}

export const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve((reader.result as string).split(',')[1])
  reader.onerror = reject
  reader.readAsDataURL(file)
})

// redraw through a canvas: applies photo rotation (EXIF), converts WebP/GIF, caps the size
export async function chooseImage(file: File | undefined) {
  if (!file) return
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92)
    set({ picture: { url, data: url.split(',')[1], width: canvas.width, height: canvas.height } })
    setMode('image')
  } catch { toast.error('Could not read that image. Use PNG or JPG.') }
}

export function pickFile(accept: string, onFiles: (files: File[]) => void, multiple = false) {
  document.querySelector('input[data-picker]')?.remove()
  const input = Object.assign(document.createElement('input'), { type: 'file', accept, multiple, hidden: true })
  input.dataset.picker = ''
  input.onchange = () => { onFiles([...(input.files ?? [])]); input.remove() }
  document.body.append(input) // some browsers ignore a detached input
  input.click()
}
export const openPdf = () => pickFile('application/pdf,.pdf', files => upload(files[0]))

export const scrollToPage = (page: number) => document.getElementById('page-' + page)?.scrollIntoView({ behavior: 'smooth' })
