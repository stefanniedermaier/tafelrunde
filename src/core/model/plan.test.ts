// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  addDays,
  addPantryItem,
  addPlanEntry,
  getMeals,
  getPantry,
  getPlanEntry,
  ideaPool,
  isInPantry,
  isPlanDate,
  movePlanEntry,
  planEntries,
  removePantryItem,
  removePlanEntry,
  setMeals,
  setPlanStatus,
  updatePlanEntry,
  weekStart,
} from './plan'

const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
}

describe('Datum', () => {
  it('rechnet mit Kalendertagen und Wochen ab Montag', () => {
    expect(isPlanDate('2026-02-29')).toBe(false)
    expect(isPlanDate('2028-02-29')).toBe(true)
    expect(isPlanDate('2026-1-1')).toBe(false)
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(weekStart('2026-11-29')).toBe('2026-11-23') // Sonntag → Montag davor
    expect(weekStart('2026-11-23')).toBe('2026-11-23')
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30') // Zeitumstellung
  })
})

describe('Wochenplan', () => {
  it('plant, verschiebt, ändert und sortiert Einträge', () => {
    const doc = new Y.Doc()
    setMeals(doc, ['Mittagessen', 'Abendessen'])
    const [mittag, abend] = getMeals(doc)
    const a = addPlanEntry(
      doc,
      { title: 'Pizza', date: '2026-11-24', meal: abend!.id, recipe: 'catalog:x', servings: 4 },
      'p',
      1,
    )
    const b = addPlanEntry(doc, { title: 'Suppe', date: '2026-11-24', meal: mittag!.id }, 'p', 2)
    const c = addPlanEntry(doc, { title: 'Lasagne' }, 'p', 3)
    expect(planEntries(doc).map((e) => e.title)).toEqual(['Suppe', 'Pizza'])
    expect(ideaPool(doc).map((e) => e.id)).toEqual([c])

    movePlanEntry(doc, c, { date: '2026-11-25', meal: abend!.id })
    movePlanEntry(doc, b, { date: undefined })
    expect(planEntries(doc, { from: '2026-11-23', to: '2026-11-29' }).map((e) => e.title)).toEqual([
      'Pizza',
      'Lasagne',
    ])
    expect(ideaPool(doc).map((e) => e.title)).toEqual(['Suppe'])

    updatePlanEntry(doc, a, { servings: 6, note: 'mit Salat' })
    setPlanStatus(doc, a, 'cooked')
    expect(getPlanEntry(doc, a)).toMatchObject({
      servings: 6,
      note: 'mit Salat',
      status: 'cooked',
      recipe: 'catalog:x',
    })
    updatePlanEntry(doc, a, { servings: undefined })
    expect(getPlanEntry(doc, a)?.servings).toBeUndefined()
    removePlanEntry(doc, a)
    expect(getPlanEntry(doc, a)).toBeUndefined()
  })

  it('führt gleichzeitiges Verschieben und Ändern zusammen', () => {
    const a = new Y.Doc()
    const id = addPlanEntry(a, { title: 'Pizza', date: '2026-11-24' }, 'p')
    const b = new Y.Doc()
    sync(a, b)
    movePlanEntry(a, id, { date: '2026-11-26' })
    updatePlanEntry(b, id, { servings: 2 })
    sync(a, b)
    expect(getPlanEntry(b, id)).toMatchObject({ date: '2026-11-26', servings: 2 })
  })

  it('prüft Eingaben', () => {
    const doc = new Y.Doc()
    expect(() => addPlanEntry(doc, { title: '  ' }, 'p')).toThrow()
    expect(() => addPlanEntry(doc, { title: 'X', date: '2026-13-01' }, 'p')).toThrow()
  })
})

describe('Mahlzeiten', () => {
  it('Standard ist Abendessen; IDs bleiben beim Umbenennen der Liste erhalten', () => {
    const doc = new Y.Doc()
    expect(getMeals(doc).map((m) => m.name)).toEqual(['Abendessen'])
    const first = setMeals(doc, ['Mittagessen', ' Abendessen ', 'abendessen'])
    expect(first.map((m) => m.name)).toEqual(['Mittagessen', 'Abendessen'])
    const second = setMeals(doc, ['Frühstück', 'Abendessen'])
    expect(second[1]!.id).toBe(first[1]!.id)
    expect(() => setMeals(doc, [' '])).toThrow()
  })
})

describe('Grundvorräte', () => {
  it('merkt sich Zutaten unabhängig von der Schreibweise', () => {
    const doc = new Y.Doc()
    addPantryItem(doc, 'Salz')
    addPantryItem(doc, ' Olivenöl ')
    expect(isInPantry(doc, 'salz')).toBe(true)
    expect(getPantry(doc)).toEqual(['Olivenöl', 'Salz'])
    removePantryItem(doc, 'SALZ')
    expect(getPantry(doc)).toEqual(['Olivenöl'])
  })
})
