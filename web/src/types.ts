export type Rect = [number, number, number, number]
export interface Segment { id: number; text: string; size: number; color: string; bold: boolean; italic: boolean; font: string; box: Rect }
export interface Shape { id: number; kind: 'box' | 'image'; box: Rect; color: string | null; fill: string | null; width: number }
export interface Field { id: number | string; name: string; type: string; value: string | boolean | null; options?: string[]; box: Rect }
export interface PageInfo { width: number; height: number; segments: Segment[]; boxes: Shape[]; fields: Field[] }
export interface Doc { id: string; name: string; version: number; canUndo: boolean; canRedo: boolean; pages: PageInfo[]; message?: string }
export interface FileResult { name: string; mime: string; data: string; note?: string }
export interface Picture { url: string; data: string; width: number; height: number }
export interface Mark { page: number; box: Rect; kind: 'redact' | 'diff' }
export type Mode = 'text' | 'box' | 'image' | 'redact' | null
export type Target = { page: number; seg: Segment } | { page: number; seg?: undefined; x: number; y: number }
