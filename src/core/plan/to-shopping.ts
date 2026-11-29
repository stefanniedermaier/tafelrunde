// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Von Rezepten und Wochenplan zur Einkaufsliste (plan/05-phase-3-planung.md, 3.3–3.7).
 *
 * 1. `collectLines` sammelt die Zutaten der gewählten Rezepte (mit Faktor),
 *    löst Unterrezepte auf – oder lässt sie weg bzw. übernimmt sie als einen
 *    Posten – und führt gleiche Zutaten über die Katalog-ID zusammen.
 * 2. Die Oberfläche zeigt die Zeilen als Vorschau (abwählen, Mengen ändern).
 * 3. `applyLines` schreibt sie in eine Liste; jeder Eintrag merkt sich seine
 *    Anteile je Rezept bzw. Planeintrag.
 * 4. `planChanges` berechnet, wie sich offene Einträge ändern, wenn ein
 *    Planeintrag entfällt oder andere Portionen bekommt; `applyChanges` setzt
 *    das nach Rückfrage um.
 */

import type * as Y from 'yjs'
import type { CatalogIndex } from '../catalog/catalog-index'
import { normalizeName } from '../catalog/categories'
import {
  type Contribution,
  type Item,
  addItem,
  getItems,
  removeItem,
  setItemContributions,
} from '../model/shopping'
import { type Amount, addAmounts, formatAmount, parseQuantity } from '../recipe/amount'
import type { ParsedRecipe } from '../recipe/recipe'
import { type RecipeEntry, type RecipeIndex, referenceFactor, resolveReference } from '../recipe/references'

/** Ein Rezept, das auf die Liste soll. */
export interface RecipeSource {
  entry: RecipeEntry
  /** Skalierung gegenüber dem Rezept (z. B. 6 statt 4 Portionen = 1,5). */
  factor: number
  /** Herkunft in der Liste, z. B. „Pizza“. */
  label: string
  planEntryId?: string
}

/** Was mit einem Unterrezept geschieht (3.5). */
export type SubRecipeChoice = 'resolve' | 'omit' | 'item'

export interface SubRecipeUse {
  key: string
  title: string
  /** Rezepte, die es verwenden. */
  usedBy: string[]
}

export interface ProposedLine {
  /** Schlüssel zum Zusammenführen: Katalog-ID oder normalisierter Name. */
  key: string
  name: string
  amounts: Amount[]
  contributions: Contribution[]
  optional: boolean
  /** Steht im Haushalt unter „immer im Haus“ (3.6). */
  pantry: boolean
  /** Vorauswahl für die Vorschau: Grundvorräte und Optionales sind abgewählt. */
  selected: boolean
}

export interface CollectOptions {
  catalog?: Pick<CatalogIndex, 'id' | 'name'>
  isPantry?: (name: string) => boolean
  subRecipes?: ReadonlyMap<string, SubRecipeChoice>
}

const MAX_DEPTH = 8

export function lineKey(name: string, catalog?: Pick<CatalogIndex, 'id'>): string {
  const n = normalizeName(name)
  const id = catalog?.id(n)
  return id ? `c:${id}` : `n:${n}`
}

function addTo(list: Amount[], amount: Amount): void {
  for (let i = 0; i < list.length; i++) {
    const sum = addAmounts(list[i]!, amount)
    if (sum) {
      list[i] = sum
      return
    }
  }
  list.push(amount)
}

function scaled(amount: Amount | undefined, factor: number): Amount | undefined {
  if (!amount) return undefined
  if (amount.kind === 'number' && amount.scalable) return { ...amount, value: amount.value * factor }
  if (amount.kind === 'range' && amount.scalable) {
    return { ...amount, min: amount.min * factor, max: amount.max * factor }
  }
  return amount
}

export function collectLines(
  index: RecipeIndex,
  sources: readonly RecipeSource[],
  options: CollectOptions = {},
): { lines: ProposedLine[]; subRecipes: SubRecipeUse[] } {
  const lines = new Map<string, ProposedLine>()
  const subRecipes = new Map<string, SubRecipeUse>()

  const contribute = (
    key: string,
    name: string,
    amount: Amount | undefined,
    optional: boolean,
    source: RecipeSource,
  ) => {
    let line = lines.get(key)
    if (!line) {
      const catalogName = key.startsWith('c:') ? options.catalog?.name(key.slice(2)) : undefined
      const pantry = options.isPantry?.(name) ?? false
      line = {
        key,
        name: catalogName ?? name,
        amounts: [],
        contributions: [],
        optional,
        pantry,
        selected: false,
      }
      lines.set(key, line)
    } else line.optional &&= optional
    if (amount) addTo(line.amounts, amount)
    let c = line.contributions.find(
      (x) => x.label === source.label && x.planEntryId === source.planEntryId,
    )
    if (!c) {
      c = { label: source.label, amounts: [] }
      if (source.planEntryId) c.planEntryId = source.planEntryId
      line.contributions.push(c)
    }
    if (amount) addTo(c.amounts as Amount[], amount)
  }

  const walk = (
    recipe: ParsedRecipe,
    scope: string,
    factor: number,
    source: RecipeSource,
    seen: ReadonlySet<string>,
    depth: number,
  ) => {
    for (const ingredient of recipe.ingredients) {
      if (ingredient.hidden) continue
      const amount = scaled(ingredient.amount, factor)
      if (!ingredient.reference) {
        contribute(lineKey(ingredient.name, options.catalog), ingredient.name, amount, ingredient.optional, source)
        continue
      }
      const target = resolveReference(index, ingredient.reference, scope)
      if (target && depth < MAX_DEPTH && !seen.has(target.key)) {
        const use = subRecipes.get(target.key) ?? {
          key: target.key,
          title: target.recipe.meta.title || ingredient.name,
          usedBy: [],
        }
        if (!use.usedBy.includes(source.label)) use.usedBy.push(source.label)
        subRecipes.set(target.key, use)
        const choice = options.subRecipes?.get(target.key) ?? 'resolve'
        if (choice === 'omit') continue
        if (choice === 'resolve') {
          // Unterrezept relativ zu seiner Ausbeute; ohne umrechenbare Menge einmal ganz.
          const sub = referenceFactor(amount, target.recipe) ?? factor
          walk(target.recipe, target.scope, sub, source, new Set([...seen, target.key]), depth + 1)
          continue
        }
      }
      // Als ein Posten (gewählt oder nicht auflösbar).
      contribute(`r:${normalizeName(ingredient.reference)}`, ingredient.name, amount, ingredient.optional, source)
    }
  }

  for (const source of sources) {
    walk(source.entry.recipe, source.entry.scope, source.factor, source, new Set([source.entry.key]), 0)
  }
  const result = [...lines.values()].map((line) => ({ ...line, selected: !line.pantry && !line.optional }))
  return { lines: result, subRecipes: [...subRecipes.values()] }
}

// --- Mengen als Text (für die Liste) -------------------------------------------------------

/** Mengen eines Eintrags als Menge und Einheit („1,5“ „kg“ oder „500 g + 2 EL“ ohne Einheit). */
export function amountsToFields(amounts: readonly Amount[]): { quantity: string; unit: string } {
  if (amounts.length === 0) return { quantity: '', unit: '' }
  if (amounts.length === 1) {
    const text = formatAmount(amounts[0])
    const a = amounts[0]!
    if (a.kind === 'number' || a.kind === 'range') {
      // formatAmount wechselt ggf. die Einheit (1500 g → 1,5 kg); Zahl und Einheit trennen.
      const m = /^(\S+)\s*(.*)$/.exec(text)
      return { quantity: m?.[1] ?? text, unit: m?.[2] ?? '' }
    }
    return { quantity: text, unit: '' }
  }
  return { quantity: amounts.map(formatAmount).join(' + '), unit: '' }
}

/** Liest eine von Hand eingegebene Menge („2“, „1,5 kg“) als Menge zum Zusammenzählen. */
export function fieldsToAmount(quantity: string, unit: string): Amount | undefined {
  const q = parseQuantity(`${quantity} ${unit}`.trim())
  if (!q) return undefined
  return { kind: 'number', value: q.value, unit: q.unit, scalable: true }
}

function sumAmounts(lists: readonly (readonly Amount[])[]): Amount[] {
  const out: Amount[] = []
  for (const list of lists) for (const a of list) addTo(out, a)
  return out
}

const describe = (i: Pick<Item, 'quantity' | 'unit'>) => [i.quantity, i.unit].filter(Boolean).join(' ')

// --- Übernehmen ---------------------------------------------------------------------------

/**
 * Schreibt die gewählten Zeilen in eine Liste. Steht dieselbe Zutat schon
 * offen auf der Liste, wird sie ergänzt statt doppelt angelegt.
 */
export function applyLines(
  doc: Y.Doc,
  listId: string,
  lines: readonly ProposedLine[],
  by: string,
  catalog?: Pick<CatalogIndex, 'id'>,
  now = Date.now(),
): string[] {
  const touched: string[] = []
  const open = getItems(doc, listId).filter((i) => !i.checked)
  doc.transact(() => {
    for (const line of lines) {
      const existing = open.find((i) => lineKey(i.name, catalog) === line.key)
      if (existing?.locked) {
        // Menge wurde von Hand geändert: aktuelle Menge plus Neues, Herkunft ergänzen.
        const current = fieldsToAmount(existing.quantity, existing.unit)
        const total = sumAmounts([current ? [current] : [], line.amounts])
        const fields = current ? amountsToFields(total) : {
          quantity: [describe(existing), amountsToFields(line.amounts).quantity].filter(Boolean).join(' + '),
          unit: '',
        }
        setItemContributions(doc, existing.id, {
          ...fields,
          contributions: [...(existing.contributions ?? []), ...line.contributions],
          base: existing.base,
        })
        touched.push(existing.id)
      } else if (existing) {
        const base = existing.base ?? (existing.contributions ? undefined : existing)
        const baseAmount = base ? fieldsToAmount(base.quantity, base.unit) : undefined
        const contributions = [...(existing.contributions ?? []), ...line.contributions]
        const total = sumAmounts([
          baseAmount ? [baseAmount] : [],
          ...contributions.map((c) => c.amounts as Amount[]),
        ])
        const baseText = base && (base.quantity || base.unit) && !baseAmount
          ? [base.quantity, base.unit].filter(Boolean).join(' ')
          : ''
        const fields = amountsToFields(total)
        setItemContributions(doc, existing.id, {
          quantity: [baseText, fields.quantity].filter(Boolean).join(' + '),
          unit: baseText ? '' : fields.unit,
          contributions,
          base: base ? { quantity: base.quantity, unit: base.unit } : undefined,
        })
        touched.push(existing.id)
      } else {
        const fields = amountsToFields(line.amounts)
        const id = addItem(doc, listId, { name: line.name, ...fields }, by, now)
        setItemContributions(doc, id, { ...fields, contributions: line.contributions })
        touched.push(id)
      }
    }
  })
  return touched
}

// --- Änderungen im Plan nachziehen (3.7) --------------------------------------------------------

export interface ItemChange {
  itemId: string
  name: string
  before: string
  /** Neue Menge; `null` = Eintrag entfernen. */
  after: string | null
  /** Neue Anteile, wenn der Eintrag bleibt. */
  contributions: Contribution[]
  fields?: { quantity: string; unit: string }
}


/**
 * Wie ändern sich die offenen Einträge, wenn der Planeintrag `planEntryId`
 * entfällt (`replacement` fehlt) oder neu berechnet wurde (`replacement` sind
 * seine neuen Zeilen, z. B. mit anderer Portionenzahl)?
 */
export function planChanges(
  doc: Y.Doc,
  listIds: readonly string[],
  planEntryId: string,
  replacement?: readonly ProposedLine[],
  catalog?: Pick<CatalogIndex, 'id'>,
): ItemChange[] {
  const changes: ItemChange[] = []
  for (const listId of listIds) {
    for (const item of getItems(doc, listId)) {
      if (item.checked || !item.contributions?.some((c) => c.planEntryId === planEntryId)) continue
      const others = item.contributions.filter((c) => c.planEntryId !== planEntryId)
      const line = replacement?.find((l) => l.key === lineKey(item.name, catalog))
      const mine = line?.contributions.filter((c) => c.planEntryId === planEntryId) ?? []
      const contributions = [...others, ...mine]
      const baseAmount = item.base ? fieldsToAmount(item.base.quantity, item.base.unit) : undefined
      const hasBase = !!item.base && !!(item.base.quantity || item.base.unit)
      if (!contributions.length && !hasBase) {
        changes.push({ itemId: item.id, name: item.name, before: describe(item), after: null, contributions: [] })
        continue
      }
      if (item.locked) {
        // Von Hand geänderte Menge bleibt; nur die Herkunft wird angepasst.
        if (contributions.length !== item.contributions.length) {
          changes.push({
            itemId: item.id,
            name: item.name,
            before: describe(item),
            after: describe(item),
            contributions,
            fields: { quantity: item.quantity, unit: item.unit },
          })
        }
        continue
      }
      const fields = amountsToFields(
        sumAmounts([baseAmount ? [baseAmount] : [], ...contributions.map((c) => c.amounts as Amount[])]),
      )
      const after = describe(fields)
      if (after !== describe(item) || contributions.length !== item.contributions.length) {
        changes.push({ itemId: item.id, name: item.name, before: describe(item), after, contributions, fields })
      }
    }
  }
  return changes
}

export function applyChanges(doc: Y.Doc, changes: readonly ItemChange[]): void {
  doc.transact(() => {
    for (const change of changes) {
      if (change.after === null) removeItem(doc, change.itemId)
      else if (change.fields) {
        const item = getItemBase(doc, change.itemId)
        setItemContributions(doc, change.itemId, {
          ...change.fields,
          contributions: change.contributions,
          base: item,
        })
      }
    }
  })
}

function getItemBase(doc: Y.Doc, itemId: string): { quantity: string; unit: string } | undefined {
  const entry = doc.getMap<Y.Map<unknown>>('items').get(itemId)
  const base = entry?.get('base') as { quantity?: unknown; unit?: unknown } | undefined
  return base && typeof base.quantity === 'string' && typeof base.unit === 'string'
    ? { quantity: base.quantity, unit: base.unit }
    : undefined
}

/** Kurzform der Herkunft für die Anzeige. */
export function formatSources(labels: readonly string[]): string {
  return labels.length ? `für: ${labels.join(', ')}` : ''
}

