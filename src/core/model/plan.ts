// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Wochenplan, Ideen-Pool, Mahlzeiten und Grundvorräte im Dokument `live`
 * (plan/05-phase-3-planung.md, 3.1, 3.2 und 3.6).
 *
 * Planeinträge legt immer ein Gerät an – eine eigene `Y.Map` je Eintrag ist
 * daher richtig; gleichzeitiges Verschieben und Ändern der Portionen werden
 * so zusammengeführt. Mahlzeiten und Grundvorräte sind flach gespeichert.
 */

import * as Y from 'yjs'
import { normalizeName } from '../catalog/categories'
import { randomId } from '../crypto/ids'

export interface Meal {
  id: string
  name: string
}

export const DEFAULT_MEALS: readonly Meal[] = [{ id: 'abend', name: 'Abendessen' }]

export type PlanStatus = 'planned' | 'cooked'

export interface PlanEntry {
  id: string
  /** `YYYY-MM-DD`; fehlt im Ideen-Pool. */
  date?: string
  meal: string
  /** Rezept-Schlüssel wie im Rezept-Index (`space:<bereich>/<id>` oder `catalog:<pfad>`). */
  recipe?: string
  /** Titel zum Zeitpunkt der Planung – falls das Rezept nicht (mehr) auffindbar ist. */
  title: string
  servings?: number
  note: string
  status: PlanStatus
  createdAt: number
  createdBy: string
}

export type PlanEntryInput = Partial<
  Pick<PlanEntry, 'date' | 'meal' | 'recipe' | 'servings' | 'note'>
> & { title: string }

const ROOT = { plan: 'plan', meals: 'planMeals', pantry: 'pantry' } as const
const DATE = /^\d{4}-\d{2}-\d{2}$/

const entries = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>(ROOT.plan)

export function isPlanDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false
  const d = new Date(`${value}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/** Lokales Datum als `YYYY-MM-DD`. */
export function toPlanDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function addDays(planDate: string, days: number): string {
  const d = new Date(`${planDate}T12:00:00`)
  d.setDate(d.getDate() + days)
  return toPlanDate(d)
}

/** Montag der Woche, in der `planDate` liegt. */
export function weekStart(planDate: string): string {
  const d = new Date(`${planDate}T12:00:00`)
  return addDays(planDate, -((d.getDay() + 6) % 7))
}

function cleanText(value: string | undefined, max: number): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function cleanServings(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? Math.min(Math.round(value * 100) / 100, 999)
    : undefined
}

export function addPlanEntry(
  doc: Y.Doc,
  input: PlanEntryInput,
  by: string,
  now = Date.now(),
): string {
  const title = cleanText(input.title, 120)
  if (!title) throw new Error('Titel fehlt')
  if (input.date !== undefined && !isPlanDate(input.date)) throw new Error('ungültiges Datum')
  const id = randomId()
  const entry = new Y.Map<unknown>()
  doc.transact(() => {
    entries(doc).set(id, entry)
    if (input.date) entry.set('date', input.date)
    entry.set('meal', input.meal ?? DEFAULT_MEALS[0]!.id)
    if (input.recipe) entry.set('recipe', input.recipe)
    entry.set('title', title)
    const servings = cleanServings(input.servings)
    if (servings) entry.set('servings', servings)
    entry.set('note', cleanText(input.note, 500))
    entry.set('status', 'planned')
    entry.set('createdAt', now)
    entry.set('createdBy', by)
  })
  return id
}

/** Verschieben: anderer Tag oder andere Mahlzeit; ohne Datum zurück in den Ideen-Pool. */
export function movePlanEntry(
  doc: Y.Doc,
  id: string,
  to: { date?: string | undefined; meal?: string },
): void {
  const entry = entries(doc).get(id)
  if (!entry) return
  if (to.date !== undefined && !isPlanDate(to.date)) throw new Error('ungültiges Datum')
  doc.transact(() => {
    if (to.date) entry.set('date', to.date)
    else entry.delete('date')
    if (to.meal) entry.set('meal', to.meal)
  })
}

export function updatePlanEntry(
  doc: Y.Doc,
  id: string,
  patch: { servings?: number | undefined; note?: string; title?: string },
): void {
  const entry = entries(doc).get(id)
  if (!entry) return
  doc.transact(() => {
    if ('servings' in patch) {
      const servings = cleanServings(patch.servings)
      if (servings) entry.set('servings', servings)
      else entry.delete('servings')
    }
    if (patch.note !== undefined) entry.set('note', cleanText(patch.note, 500))
    if (patch.title !== undefined && cleanText(patch.title, 120)) {
      entry.set('title', cleanText(patch.title, 120))
    }
  })
}

export function setPlanStatus(doc: Y.Doc, id: string, status: PlanStatus): void {
  entries(doc).get(id)?.set('status', status)
}

/** Rezept-Verweis in allen Planeinträgen ersetzen (das Rezept ist umgezogen). */
export function replacePlanRecipe(doc: Y.Doc, from: string, to: string): number {
  let n = 0
  doc.transact(() => {
    entries(doc).forEach((m) => {
      if (m instanceof Y.Map && m.get('recipe') === from) {
        m.set('recipe', to)
        n++
      }
    })
  })
  return n
}

export function removePlanEntry(doc: Y.Doc, id: string): void {
  entries(doc).delete(id)
}

function readEntry(id: string, m: Y.Map<unknown>): PlanEntry | undefined {
  const s = (k: string) => (typeof m.get(k) === 'string' ? (m.get(k) as string) : undefined)
  const title = s('title')
  if (!title) return undefined
  const entry: PlanEntry = {
    id,
    meal: s('meal') ?? DEFAULT_MEALS[0]!.id,
    title,
    note: s('note') ?? '',
    status: m.get('status') === 'cooked' ? 'cooked' : 'planned',
    createdAt: typeof m.get('createdAt') === 'number' ? (m.get('createdAt') as number) : 0,
    createdBy: s('createdBy') ?? '',
  }
  const date = s('date')
  if (date && isPlanDate(date)) entry.date = date
  const recipe = s('recipe')
  if (recipe) entry.recipe = recipe
  const servings = m.get('servings')
  if (typeof servings === 'number' && servings > 0) entry.servings = servings
  return entry
}

export function getPlanEntry(doc: Y.Doc, id: string): PlanEntry | undefined {
  const m = entries(doc).get(id)
  return m instanceof Y.Map ? readEntry(id, m) : undefined
}

/** Einträge im Zeitraum `[from, to]` (einschließlich), nach Datum, Mahlzeit, Anlage sortiert. */
export function planEntries(
  doc: Y.Doc,
  range?: { from: string; to: string },
  meals: readonly Meal[] = getMeals(doc),
): PlanEntry[] {
  const order = new Map(meals.map((m, i) => [m.id, i]))
  const out: PlanEntry[] = []
  entries(doc).forEach((m, id) => {
    if (!(m instanceof Y.Map)) return
    const e = readEntry(id, m)
    if (!e?.date) return
    if (range && (e.date < range.from || e.date > range.to)) return
    out.push(e)
  })
  return out.sort(
    (a, b) =>
      a.date!.localeCompare(b.date!) ||
      (order.get(a.meal) ?? 99) - (order.get(b.meal) ?? 99) ||
      a.createdAt - b.createdAt,
  )
}

/** Ideen-Pool: Einträge ohne Datum. */
export function ideaPool(doc: Y.Doc): PlanEntry[] {
  const out: PlanEntry[] = []
  entries(doc).forEach((m, id) => {
    if (!(m instanceof Y.Map)) return
    const e = readEntry(id, m)
    if (e && !e.date) out.push(e)
  })
  return out.sort((a, b) => a.createdAt - b.createdAt)
}

// --- Mahlzeiten -------------------------------------------------------------------

export function getMeals(doc: Y.Doc): Meal[] {
  const value = doc.getMap<unknown>(ROOT.meals).get('meals')
  if (!Array.isArray(value)) return [...DEFAULT_MEALS]
  const meals = value.filter(
    (m): m is Meal =>
      typeof (m as Meal)?.id === 'string' &&
      typeof (m as Meal)?.name === 'string' &&
      !!(m as Meal).name,
  )
  return meals.length ? meals : [...DEFAULT_MEALS]
}

/** Mahlzeiten des Haushalts festlegen (z. B. nur Abendessen, oder Mittag und Abend). */
export function setMeals(doc: Y.Doc, names: readonly string[]): Meal[] {
  const current = getMeals(doc)
  const meals: Meal[] = []
  for (const raw of names) {
    const name = cleanText(raw, 40)
    if (!name || meals.some((m) => normalizeName(m.name) === normalizeName(name))) continue
    // Bestehende IDs behalten, damit eingeplante Einträge ihrer Mahlzeit zugeordnet bleiben.
    const existing = current.find((m) => normalizeName(m.name) === normalizeName(name))
    meals.push({ id: existing?.id ?? randomId(), name })
  }
  if (!meals.length) throw new Error('Mindestens eine Mahlzeit')
  doc.getMap<unknown>(ROOT.meals).set('meals', meals)
  return meals
}

// --- Grundvorräte (3.6) -------------------------------------------------------------

const pantry = (doc: Y.Doc) => doc.getMap<unknown>(ROOT.pantry)

export function addPantryItem(doc: Y.Doc, name: string): void {
  const clean = cleanText(name, 60)
  if (clean) pantry(doc).set(normalizeName(clean), clean)
}

export function removePantryItem(doc: Y.Doc, name: string): void {
  pantry(doc).delete(normalizeName(name))
}

export function getPantry(doc: Y.Doc): string[] {
  const out: string[] = []
  for (const value of pantry(doc).values()) if (typeof value === 'string') out.push(value)
  return out.sort((a, b) => a.localeCompare(b, 'de'))
}

export function isInPantry(doc: Y.Doc, name: string): boolean {
  return pantry(doc).has(normalizeName(name))
}
