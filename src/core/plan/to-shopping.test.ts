// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { buildCatalogIndex } from '../catalog/catalog-index'
import { normalizeName } from '../catalog/categories'
import { addPantryItem, isInPantry } from '../model/plan'
import {
  addItem,
  categoryFor,
  createList,
  getItems,
  itemSources,
  setChecked,
  updateItem,
} from '../model/shopping'
import { formatAmount } from '../recipe/amount'
import { parseRecipe } from '../recipe/recipe'
import type { RecipeEntry, RecipeIndex } from '../recipe/references'
import {
  type RecipeSource,
  amountsToFields,
  applyChanges,
  applyLines,
  collectLines,
  planChanges,
} from './to-shopping'

const catalog = buildCatalogIndex({
  items: [
    { id: 'mehl', name: 'Mehl', category: 'backen', synonyms: ['Weizenmehl'] },
    { id: 'zwiebeln', name: 'Zwiebeln', category: 'obst-gemuese', synonyms: ['Zwiebel'] },
    { id: 'tomaten', name: 'Tomaten', category: 'obst-gemuese', synonyms: ['Tomate'] },
    { id: 'milch', name: 'Milch', category: 'milch-kaese-eier' },
    { id: 'salz', name: 'Salz', category: 'gewuerze-oele-saucen' },
    { id: 'oel', name: 'Olivenöl', category: 'gewuerze-oele-saucen' },
    { id: 'kaese', name: 'Reibekäse', category: 'milch-kaese-eier' },
    { id: 'hefe', name: 'Frische Hefe', category: 'backen', synonyms: ['Hefe'] },
    { id: 'butter', name: 'Butter', category: 'milch-kaese-eier' },
    { id: 'speck', name: 'Speck', category: 'fleisch-wurst-fisch' },
  ],
})

const entry = (key: string, src: string): RecipeEntry => ({ key, scope: 'a', recipe: parseRecipe(src) })

const TEIG = entry(
  'teig',
  '---\ntitle: Hefeteig\nyield: 800 g\n---\n@Weizenmehl{500%g} @Milch{250%ml} @Hefe{1/2%Würfel} @Salz{=1%Prise}',
)
const PIZZA = entry(
  'pizza',
  '---\ntitle: Pizza\nservings: 4\n---\n@./Hefeteig{400%g} @Tomaten{400%g} @Reibekäse{200%g} @Olivenöl{2%EL} @Salz{}',
)
const ZWIEBELKUCHEN = entry(
  'zk',
  '---\ntitle: Zwiebelkuchen\nservings: 8\n---\n@./Hefeteig{800%g} @Zwiebeln{1%kg} @Speck{150%g} @Butter{30%g} @Salz{}',
)
const SUPPE = entry(
  'suppe',
  '---\ntitle: Tomatensuppe\nservings: 4\n---\n@Tomaten{1%kg} @Zwiebel{2} @Olivenöl{3%EL} @Milch{0,1%l} @?Basilikum{1%Bund}',
)
const NUDELN = entry(
  'nudeln',
  '---\ntitle: Nudeln\nservings: 4\n---\n@Spaghetti{400%g} @Tomaten{200%g} @Zwiebeln{1}',
)
const BROT = entry('brot', '---\ntitle: Brot\nservings: 1\n---\n@Mehl{0,5%kg} @Wasser{350%ml} @Hefe{1/4%Würfel}')

const index: RecipeIndex = { entries: [TEIG, PIZZA, ZWIEBELKUCHEN, SUPPE, NUDELN, BROT] }
const src = (e: RecipeEntry, factor = 1, planEntryId?: string): RecipeSource => ({
  entry: e,
  factor,
  label: e.recipe.meta.title,
  ...(planEntryId ? { planEntryId } : {}),
})
const show = (lines: ReturnType<typeof collectLines>['lines']) =>
  Object.fromEntries(lines.map((l) => [l.name, l.amounts.map(formatAmount).join(' + ')]))

describe('Zutaten zur Einkaufsliste', () => {
  it('Woche mit fünf Rezepten: zusammengeführt, mit Herkunft, Unterrezepte aufgelöst', () => {
    const { lines, subRecipes } = collectLines(
      index,
      [src(PIZZA, 1, 'p1'), src(ZWIEBELKUCHEN, 1, 'p2'), src(SUPPE, 1, 'p3'), src(NUDELN, 1, 'p4'), src(BROT, 2, 'p5')],
      { catalog },
    )
    expect(show(lines)).toEqual({
      Mehl: '1,75 kg', // 250 g (Pizza) + 500 g (Zwiebelkuchen) + 2 · 500 g (Brot)
      Milch: '475 ml', // 125 + 250 + 100
      'Frische Hefe': '1,25 Würfel', // 0,25 + 0,5 + 2 · 0,25
      Salz: '2 Prise', // fixe Prise aus jedem Teig, ohne Menge aus den Rezepten
      Tomaten: '1,6 kg', // 400 g + 1 kg + 200 g
      Reibekäse: '200 g',
      Olivenöl: '5 EL',
      Zwiebeln: '1 kg + 3', // Masse und Stück bleiben getrennt
      Speck: '150 g',
      Butter: '30 g',
      Basilikum: '1 Bund',
      Spaghetti: '400 g',
      Wasser: '700 ml',
    })
    const mehl = lines.find((l) => l.name === 'Mehl')!
    expect(mehl.contributions.map((c) => c.label)).toEqual(['Pizza', 'Zwiebelkuchen', 'Brot'])
    expect(subRecipes).toEqual([{ key: 'teig', title: 'Hefeteig', usedBy: ['Pizza', 'Zwiebelkuchen'] }])
    // Optionales ist abgewählt
    expect(lines.find((l) => l.name === 'Basilikum')!.selected).toBe(false)
    expect(lines.find((l) => l.name === 'Tomaten')!.selected).toBe(true)
  })

  it('Unterrezept schon vorhanden: weglassen oder als ein Posten', () => {
    const omit = collectLines(index, [src(PIZZA)], { catalog, subRecipes: new Map([['teig', 'omit']]) })
    expect(show(omit.lines)).not.toHaveProperty('Mehl')
    const item = collectLines(index, [src(PIZZA)], { catalog, subRecipes: new Map([['teig', 'item']]) })
    expect(show(item.lines)).toMatchObject({ Hefeteig: '400 g' })
    expect(show(item.lines)).not.toHaveProperty('Mehl')
  })

  it('Grundvorräte sind markiert und nicht vorausgewählt', () => {
    const doc = new Y.Doc()
    addPantryItem(doc, 'Salz')
    addPantryItem(doc, 'Olivenöl')
    const { lines } = collectLines(index, [src(SUPPE)], { catalog, isPantry: (n) => isInPantry(doc, n) })
    const oil = lines.find((l) => l.name === 'Olivenöl')!
    expect([oil.pantry, oil.selected]).toEqual([true, false])
  })

  it('skaliert mit den Portionen', () => {
    const { lines } = collectLines(index, [src(NUDELN, 1.5)], { catalog })
    expect(show(lines)).toMatchObject({ Spaghetti: '600 g', Zwiebeln: '1,5' })
  })

  it('Mengen als Felder der Liste', () => {
    expect(amountsToFields([{ kind: 'number', value: 1500, unit: 'g', scalable: true }])).toEqual({
      quantity: '1,5',
      unit: 'kg',
    })
    expect(
      amountsToFields([
        { kind: 'number', value: 1, unit: 'kg', scalable: true },
        { kind: 'number', value: 3, unit: '', scalable: true },
      ]),
    ).toEqual({ quantity: '1 kg + 3', unit: '' })
    expect(amountsToFields([])).toEqual({ quantity: '', unit: '' })
  })
})

describe('Übernehmen und Nachziehen', () => {
  function setup() {
    const doc = new Y.Doc()
    const listId = createList(doc, 'Woche')
    return { doc, listId }
  }

  it('legt Einträge mit Kategorie und Herkunft an und ergänzt vorhandene', () => {
    const { doc, listId } = setup()
    addItem(doc, listId, { name: 'Tomate', quantity: '2' }, 'd') // von Hand, andere Schreibweise
    const { lines } = collectLines(index, [src(PIZZA, 1, 'p1'), src(NUDELN, 1, 'p2')], { catalog })
    applyLines(doc, listId, lines, 'd', catalog)
    const items = getItems(doc, listId)
    const tomaten = items.filter((i) => normalizeName(i.name).startsWith('tomate'))
    expect(tomaten).toHaveLength(1)
    // 2 Stück von Hand + 600 g aus Rezepten: unterschiedliche Größen bleiben getrennt
    expect([tomaten[0]!.quantity, tomaten[0]!.unit]).toEqual(['2 + 600 g', ''])
    expect(itemSources(tomaten[0]!)).toEqual(['Pizza', 'Nudeln'])
    const kaese = items.find((i) => i.name === 'Reibekäse')!
    expect([kaese.quantity, kaese.unit]).toEqual(['200', 'g'])
    expect(categoryFor(doc, kaese, (n) => catalog.lookup(n))).toBe('milch-kaese-eier')
  })

  it('passt offene Einträge an, wenn ein Rezept aus dem Plan entfällt', () => {
    const { doc, listId } = setup()
    const { lines } = collectLines(index, [src(PIZZA, 1, 'p1'), src(NUDELN, 1, 'p2')], { catalog })
    applyLines(doc, listId, lines, 'd', catalog)
    const kaese = getItems(doc, listId).find((i) => i.name === 'Reibekäse')!
    setChecked(doc, kaese.id, true) // schon gekauft – bleibt
    const changes = planChanges(doc, [listId], 'p1', undefined, catalog)
    expect(Object.fromEntries(changes.map((c) => [c.name, c.after]))).toEqual({
      Mehl: null,
      Milch: null,
      'Frische Hefe': null,
      Salz: null,
      Olivenöl: null,
      Tomaten: '200 g',
    })
    applyChanges(doc, changes)
    const left = getItems(doc, listId)
    expect(left.map((i) => i.name).sort()).toEqual(['Reibekäse', 'Spaghetti', 'Tomaten', 'Zwiebeln'])
    expect(itemSources(left.find((i) => i.name === 'Tomaten')!)).toEqual(['Nudeln'])
  })

  it('passt Mengen an, wenn sich die Portionen ändern; von Hand Geändertes bleibt', () => {
    const { doc, listId } = setup()
    const first = collectLines(index, [src(NUDELN, 1, 'p2')], { catalog })
    applyLines(doc, listId, first.lines, 'd', catalog)
    const zwiebeln = getItems(doc, listId).find((i) => i.name === 'Zwiebeln')!
    updateItem(doc, zwiebeln.id, { quantity: '3' }) // von Hand
    const doubled = collectLines(index, [src(NUDELN, 2, 'p2')], { catalog })
    const changes = planChanges(doc, [listId], 'p2', doubled.lines, catalog)
    expect(Object.fromEntries(changes.map((c) => [c.name, c.after]))).toEqual({
      Spaghetti: '800 g',
      Tomaten: '400 g',
    })
    applyChanges(doc, changes)
    expect(getItems(doc, listId).find((i) => i.name === 'Spaghetti')!.quantity).toBe('800')
    expect(getItems(doc, listId).find((i) => i.name === 'Zwiebeln')!.quantity).toBe('3')
  })

  it('behält eine von Hand angelegte Grundmenge beim Entfernen', () => {
    const { doc, listId } = setup()
    addItem(doc, listId, { name: 'Spaghetti', quantity: '500', unit: 'g' }, 'd')
    applyLines(doc, listId, collectLines(index, [src(NUDELN, 1, 'p2')], { catalog }).lines, 'd', catalog)
    expect(getItems(doc, listId).find((i) => i.name === 'Spaghetti')!.quantity).toBe('900')
    applyChanges(doc, planChanges(doc, [listId], 'p2', undefined, catalog))
    const spaghetti = getItems(doc, listId).find((i) => i.name === 'Spaghetti')!
    expect([spaghetti.quantity, spaghetti.unit, itemSources(spaghetti)]).toEqual(['500', 'g', []])
  })
})
