// SPDX-License-Identifier: AGPL-3.0-or-later

import { type CategoryId, isCategoryId, normalizeName } from './categories'

export type Diet = 'vegan' | 'vegetarisch' | 'pescetarisch' | 'omnivor'

export interface CatalogItem {
  id: string
  name: string
  category: CategoryId
  synonyms?: string[]
  diet?: Diet
  units?: string[]
}

export interface CatalogIndex {
  /** Kategorie zu einem normalisierten Namen oder Synonym. */
  lookup(normalizedName: string): CategoryId | undefined
  /** Katalog-ID eines Artikels (auch über Synonyme) – zum Zusammenführen. */
  id(normalizedName: string): string | undefined
  /** Anzeigename zu einer Katalog-ID. */
  name(id: string): string | undefined
  /** Ernährungsform eines Artikels, falls im Katalog bekannt. */
  diet(normalizedName: string): Diet | undefined
  /** Anzeigenamen für Vorschläge. */
  names: string[]
  size: number
}

export const EMPTY_CATALOG: CatalogIndex = {
  lookup: () => undefined,
  id: () => undefined,
  name: () => undefined,
  diet: () => undefined,
  names: [],
  size: 0,
}

const DIETS = new Set<string>(['vegan', 'vegetarisch', 'pescetarisch', 'omnivor'])

/** Baut den Index aus der (untrusted) Katalogdatei; ungültige Einträge werden übersprungen. */
export function buildCatalogIndex(data: unknown): CatalogIndex {
  const items =
    typeof data === 'object' && data !== null && Array.isArray((data as { items?: unknown }).items)
      ? ((data as { items: unknown[] }).items as Partial<CatalogItem>[])
      : []
  const byName = new Map<string, CategoryId>()
  const diets = new Map<string, Diet>()
  const ids = new Map<string, string>()
  const displayNames = new Map<string, string>()
  const names: string[] = []
  for (const item of items) {
    if (typeof item?.name !== 'string' || !isCategoryId(item.category)) continue
    names.push(item.name)
    const itemId = typeof item.id === 'string' && item.id ? item.id : undefined
    if (itemId) displayNames.set(itemId, item.name)
    for (const label of [item.name, ...(Array.isArray(item.synonyms) ? item.synonyms : [])]) {
      if (typeof label !== 'string') continue
      byName.set(normalizeName(label), item.category)
      if (itemId) ids.set(normalizeName(label), itemId)
      if (typeof item.diet === 'string' && DIETS.has(item.diet))
        diets.set(normalizeName(label), item.diet)
    }
  }
  return {
    lookup: (key) => byName.get(key),
    diet: (key) => diets.get(key),
    id: (key) => ids.get(key),
    name: (id) => displayNames.get(id),
    names: names.sort((a, b) => a.localeCompare(b, 'de')),
    size: names.length,
  }
}
