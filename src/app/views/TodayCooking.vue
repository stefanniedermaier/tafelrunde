<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { type PlanEntry, planEntries, spaceKind, spaceName, toPlanDate } from '@/core/base'
import type { SpaceHandle } from '../workspace/workspace'
import { workspace, workspaceVersion } from '../workspace/use-workspace'

/** Badge „Heute kochen“ auf der Startseite (plan/05-phase-3-planung.md, 3.2). */
const handles = shallowRef<SpaceHandle[]>([])
const version = ref(0)
const bump = () => version.value++
onMounted(async () => {
  const ws = await workspace()
  const list: SpaceHandle[] = []
  for (const r of ws.spaces()) {
    if (r.kind !== 'household' && r.kind !== 'personal') continue
    const h = await ws.space(r.id)
    h.doc.on('update', bump)
    list.push(h)
  }
  handles.value = list
})
onBeforeUnmount(() => handles.value.forEach((h) => h.doc.off('update', bump)))

const today = toPlanDate(new Date())
const entries = computed(() => {
  void version.value
  void workspaceVersion.value
  return handles.value.flatMap((h) =>
    planEntries(h.doc, { from: today, to: today })
      .filter((e) => e.status === 'planned')
      .map((e) => ({
        e,
        space: spaceName(h.doc) || (spaceKind(h.doc) === 'personal' ? 'Persönlich' : ''),
      })),
  )
})

/** Ziel direkt aus dem Rezept-Schlüssel – ohne den Rezept-Parser zu laden. */
function cookRoute(e: PlanEntry): RouteLocationRaw | undefined {
  const query = { kochen: '1', ...(e.servings ? { portionen: String(e.servings) } : {}) }
  const own = e.recipe && /^space:([\w-]+)\/([\w-]+)$/.exec(e.recipe)
  if (own) return { name: 'recipe', params: { spaceId: own[1]!, recipeId: own[2]! }, query }
  const catalog = e.recipe && /^catalog:([a-z0-9/-]+)$/.exec(e.recipe)
  if (catalog) return { name: 'catalog-recipe', params: { path: catalog[1]!.split('/') }, query }
  return undefined
}
</script>

<template>
  <section v-if="entries.length" class="today" aria-labelledby="today-title">
    <h2 id="today-title"><span class="badge">Heute kochen</span></h2>
    <ul>
      <li v-for="{ e, space } in entries" :key="e.id">
        <RouterLink v-if="cookRoute(e)" :to="cookRoute(e)!">{{ e.title }}</RouterLink>
        <span v-else>{{ e.title }}</span>
        <span class="muted">
          · {{ space }}<template v-if="e.servings"> · {{ e.servings }} Portionen</template></span
        >
      </li>
    </ul>
    <RouterLink to="/plan">Zum Wochenplan</RouterLink>
  </section>
</template>

<style scoped>
.today {
  margin-bottom: var(--space-4);
  padding: var(--space-3) var(--space-4);
  border: 2px solid var(--accent);
  border-radius: var(--radius-md);
  background: var(--surface);
}
.today h2 {
  margin: 0 0 var(--space-2);
}
.badge {
  display: inline-block;
  padding: 0 var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--font-size-md);
}
.today ul {
  margin: 0 0 var(--space-2);
  padding-left: var(--space-6);
}
.muted {
  color: var(--text-muted);
}
</style>
