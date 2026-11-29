<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  type ItemChange,
  type PlanEntry,
  type RecipeEntry,
  type RecipeSource,
  addDays,
  addPlanEntry,
  applyChanges,
  collectLines,
  getLists,
  getMeals,
  getPlanEntry,
  ideaPool,
  isInPantry,
  logCooked,
  movePlanEntry,
  planChanges,
  planEntries,
  removePlanEntry,
  setMeals,
  setPlanStatus,
  spaceKind,
  spaceName,
  toPlanDate,
  updatePlanEntry,
  weekStart,
} from '@/core'
import AppButton from '@/ui/components/AppButton.vue'
import AppDialog from '@/ui/components/AppDialog.vue'
import AppTextField from '@/ui/components/AppTextField.vue'
import { catalogIndex } from '../catalog'
import { loadCatalogRecipes } from '../recipes/catalog-recipes'
import { useRecipes } from '../recipes/recipe-store'
import { recipeRoute } from '../recipes/routes'
import { useSpace } from '../workspace/use-space'
import { workspace } from '../workspace/use-workspace'
import ShoppingPreview from './ShoppingPreview.vue'

/** Wochenplan mit Ideen-Pool (plan/05-phase-3-planung.md, 3.2, 3.7, 3.8). */
const route = useRoute()
const router = useRouter()
const { recipes, index, handles } = useRecipes()
void loadCatalogRecipes()

// --- Bereich und Woche --------------------------------------------------------------------

const spaces = computed(() =>
  handles.value
    .filter((h) => spaceKind(h.doc) === 'household' || spaceKind(h.doc) === 'personal')
    .map((h) => ({
      id: h.record.id,
      name: spaceName(h.doc) || (spaceKind(h.doc) === 'personal' ? 'Persönlich' : 'Bereich'),
      household: spaceKind(h.doc) === 'household',
    }))
    .sort((a, b) => Number(b.household) - Number(a.household)),
)
const spaceId = ref<string>()
watch(
  spaces,
  (list) => {
    const wanted = typeof route.query.bereich === 'string' ? route.query.bereich : undefined
    if (!spaceId.value || !list.some((s) => s.id === spaceId.value)) {
      spaceId.value = list.find((s) => s.id === wanted)?.id ?? list[0]?.id
    }
  },
  { immediate: true },
)
watch(spaceId, (id) => {
  if (id && route.query.bereich !== id)
    void router.replace({ query: { ...route.query, bereich: id } })
})
const { doc, version } = useSpace(spaceId, { active: true })

const today = toPlanDate(new Date())
const start = ref(weekStart(today))
const days = computed(() => Array.from({ length: 7 }, (_, i) => addDays(start.value, i)))
const meals = computed(() => (version.value, doc.value ? getMeals(doc.value) : []))
const entries = computed(() => {
  void version.value
  return doc.value ? planEntries(doc.value, { from: days.value[0]!, to: days.value[6]! }) : []
})
const pool = computed(() => (version.value, doc.value ? ideaPool(doc.value) : []))
const at = (date: string, meal: string) =>
  entries.value.filter((e) => e.date === date && e.meal === meal)

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'numeric',
  })
const weekLabel = computed(() => {
  const f = (d: string) =>
    new Date(`${d}T12:00:00`).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })
  return `${f(days.value[0]!)} – ${f(days.value[6]!)}`
})

// --- Rezepte zuordnen -----------------------------------------------------------------------

const allRecipes = computed(() => index.value.entries)
function findRecipe(key: string | undefined): RecipeEntry | undefined {
  return key ? allRecipes.value.find((e) => e.key === key) : undefined
}
function sourceFor(entry: PlanEntry, servings = entry.servings): RecipeSource | undefined {
  const recipe = findRecipe(entry.recipe)
  if (!recipe) return undefined
  const base = recipe.recipe.meta.servings
  return {
    entry: recipe,
    factor: base && servings ? servings / base : 1,
    label: entry.title,
    planEntryId: entry.id,
  }
}

// --- Hinzufügen -------------------------------------------------------------------------------

const adding = ref<{ title: string; date: string; meal: string; servings: string; note: string }>()
const recipeOptions = computed(() =>
  allRecipes.value
    .filter((e) => e.recipe.meta.title)
    .map((e) => ({ key: e.key, title: e.recipe.meta.title, catalog: e.scope === 'catalog' })),
)
function openAdd(date = '', meal = meals.value[0]?.id ?? '') {
  adding.value = { title: '', date, meal, servings: '', note: '' }
}
async function saveAdd() {
  const a = adding.value
  if (!a || !doc.value || !a.title.trim()) return
  const ws = await workspace()
  const recipe = recipeOptions.value.find(
    (r) => r.title.toLocaleLowerCase('de-DE') === a.title.trim().toLocaleLowerCase('de-DE'),
  )
  const servings =
    Number(a.servings.replace(',', '.')) || findRecipe(recipe?.key)?.recipe.meta.servings
  addPlanEntry(
    doc.value,
    {
      title: recipe?.title ?? a.title,
      ...(a.date ? { date: a.date } : {}),
      meal: a.meal,
      ...(recipe ? { recipe: recipe.key } : {}),
      ...(servings ? { servings } : {}),
      note: a.note,
    },
    ws.profile?.personId ?? '',
  )
  adding.value = undefined
}

// --- Verschieben (Dialog und Drag & Drop) -----------------------------------------------------------

const moving = ref<{ id: string; title: string; date: string; meal: string }>()
function openMove(e: PlanEntry) {
  moving.value = { id: e.id, title: e.title, date: e.date ?? '', meal: e.meal }
}
function saveMove() {
  const m = moving.value
  if (m && doc.value) movePlanEntry(doc.value, m.id, { date: m.date || undefined, meal: m.meal })
  moving.value = undefined
}
const DRAG_TYPE = 'application/x-tafelrunde-plan'
function onDragStart(event: DragEvent, e: PlanEntry) {
  event.dataTransfer?.setData(DRAG_TYPE, e.id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
function onDrop(event: DragEvent, date: string | undefined, meal?: string) {
  const id = event.dataTransfer?.getData(DRAG_TYPE)
  if (id && doc.value) movePlanEntry(doc.value, id, { date, ...(meal ? { meal } : {}) })
}

// --- Ändern, Entfernen, Gekocht – mit Rückfrage zur Einkaufsliste (3.7, 3.8) ---------------------------

const pending = shallowRef<{ text: string; changes: ItemChange[]; then: () => void }>()
function listIds(): string[] {
  return doc.value ? getLists(doc.value).map((l) => l.id) : []
}

function askOrApply(changes: ItemChange[], text: string, then: () => void) {
  if (changes.length) pending.value = { text, changes, then }
  else then()
}
function confirmPending(adjust: boolean) {
  const p = pending.value
  if (!p || !doc.value) return
  if (adjust) applyChanges(doc.value, p.changes)
  p.then()
  pending.value = undefined
}

function remove(e: PlanEntry) {
  if (!doc.value) return
  const d = doc.value
  askOrApply(
    planChanges(d, listIds(), e.id, undefined, catalogIndex()),
    `„${e.title}“ entfernen`,
    () => removePlanEntry(d, e.id),
  )
}

const editing = ref<{ id: string; title: string; servings: string; note: string }>()
function openEdit(e: PlanEntry) {
  editing.value = {
    id: e.id,
    title: e.title,
    servings: e.servings ? String(e.servings) : '',
    note: e.note,
  }
}
function saveEdit() {
  const ed = editing.value
  const d = doc.value
  if (!ed || !d) return
  const entry = getPlanEntry(d, ed.id)
  const servings = Number(ed.servings.replace(',', '.')) || undefined
  editing.value = undefined
  const apply = () => updatePlanEntry(d, ed.id, { servings, note: ed.note, title: ed.title })
  if (!entry || servings === entry.servings) return apply()
  const source = sourceFor(entry, servings)
  const replacement = source
    ? collectLines(index.value, [source], {
        catalog: catalogIndex(),
        isPantry: (n) => isInPantry(d, n),
      }).lines
    : []
  askOrApply(
    planChanges(d, listIds(), entry.id, replacement, catalogIndex()),
    `Portionen von „${entry.title}“ ändern`,
    apply,
  )
}

const cooked = ref<{ title: string; to?: ReturnType<typeof recipeRoute> }>()
async function markCooked(e: PlanEntry) {
  if (!doc.value) return
  setPlanStatus(doc.value, e.id, e.status === 'cooked' ? 'planned' : 'cooked')
  if (e.status === 'cooked') return
  const ws = await workspace()
  // Koch-Protokoll im Bereich des Rezepts (3.8).
  const own = e.recipe && /^space:([\w-]+)\/([\w-]+)$/.exec(e.recipe)
  if (own && ws.profile && ws.hasSpace(own[1]!)) {
    const h = await ws.space(own[1]!)
    if (h.library) logCooked(h.library.doc, own[2]!, ws.profile.personId)
  }
  const recipe = findRecipe(e.recipe)
  cooked.value = { title: e.title, ...(recipe ? { to: recipeRoute(recipe) } : {}) }
}

// --- Mahlzeiten ---------------------------------------------------------------------------------

const mealsText = ref<string>()
function saveMeals() {
  if (doc.value && mealsText.value !== undefined) {
    setMeals(
      doc.value,
      mealsText.value.split(',').map((m) => m.trim()),
    )
  }
  mealsText.value = undefined
}

// --- Einkaufsliste --------------------------------------------------------------------------------

const preview = ref(false)
const weekSources = computed(() =>
  entries.value.flatMap((e) => (e.status === 'planned' ? (sourceFor(e) ?? []) : [])),
)
const withoutRecipe = computed(() =>
  entries.value.filter((e) => e.status === 'planned' && !findRecipe(e.recipe)),
)

const ownRecipeKeys = computed(() => new Set(recipes.value.map((r) => r.key)))
</script>

<template>
  <h1>Wochenplan</h1>
  <div class="toolbar">
    <div v-if="spaces.length > 1" class="field">
      <label for="plan-space">Bereich</label>
      <select id="plan-space" v-model="spaceId">
        <option v-for="s in spaces" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
    </div>
    <nav class="week" aria-label="Woche wählen">
      <AppButton variant="ghost" @click="start = addDays(start, -7)">
        ‹<span class="visually-hidden"> vorige Woche</span>
      </AppButton>
      <strong aria-live="polite">{{ weekLabel }}</strong>
      <AppButton variant="ghost" @click="start = addDays(start, 7)">
        ›<span class="visually-hidden"> nächste Woche</span>
      </AppButton>
      <AppButton
        v-if="start !== weekStart(today)"
        variant="ghost"
        @click="start = weekStart(today)"
      >
        Diese Woche
      </AppButton>
    </nav>
    <AppButton variant="primary" :disabled="!weekSources.length" @click="preview = true">
      Woche auf die Einkaufsliste
    </AppButton>
  </div>
  <p v-if="withoutRecipe.length" class="muted">
    Ohne Rezept, daher nicht auf der Liste: {{ withoutRecipe.map((e) => e.title).join(', ') }}
  </p>

  <ol v-if="doc" class="days">
    <li v-for="date in days" :key="date" :class="['day', { 'day--today': date === today }]">
      <h2>
        {{ dayLabel(date) }}
        <span v-if="date === today" class="badge badge--today">Heute</span>
      </h2>
      <section
        v-for="meal in meals"
        :key="meal.id"
        class="meal"
        :aria-label="`${dayLabel(date)}, ${meal.name}`"
        @dragover.prevent
        @drop.prevent="onDrop($event, date, meal.id)"
      >
        <h3 v-if="meals.length > 1">{{ meal.name }}</h3>
        <ul class="entries">
          <li
            v-for="e in at(date, meal.id)"
            :key="e.id"
            :class="['entry', { 'entry--done': e.status === 'cooked' }]"
            draggable="true"
            @dragstart="onDragStart($event, e)"
          >
            <div class="entry__title">
              <RouterLink
                v-if="findRecipe(e.recipe) && recipeRoute(findRecipe(e.recipe)!)"
                :to="recipeRoute(findRecipe(e.recipe)!)!"
              >
                {{ e.title }}
              </RouterLink>
              <span v-else>{{ e.title }}</span>
              <span v-if="e.servings" class="muted"> · {{ e.servings }} Port.</span>
              <span v-if="e.status === 'cooked'" class="badge">gekocht</span>
            </div>
            <p v-if="e.note" class="muted entry__note">{{ e.note }}</p>
            <div class="entry__actions">
              <RouterLink
                v-if="
                  date === today &&
                  e.status === 'planned' &&
                  findRecipe(e.recipe) &&
                  recipeRoute(findRecipe(e.recipe)!)
                "
                class="cook-now"
                :to="{
                  ...(recipeRoute(findRecipe(e.recipe)!) as object),
                  query: { kochen: '1', ...(e.servings ? { portionen: String(e.servings) } : {}) },
                }"
              >
                Heute kochen<span class="visually-hidden">: {{ e.title }}</span>
              </RouterLink>
              <AppButton variant="ghost" @click="markCooked(e)">
                {{ e.status === 'cooked' ? 'Doch nicht gekocht' : 'Gekocht'
                }}<span class="visually-hidden">: {{ e.title }}</span>
              </AppButton>
              <AppButton variant="ghost" @click="openEdit(e)">
                Ändern<span class="visually-hidden">: {{ e.title }}</span>
              </AppButton>
              <AppButton variant="ghost" @click="openMove(e)">
                Verschieben<span class="visually-hidden">: {{ e.title }}</span>
              </AppButton>
              <AppButton variant="ghost" @click="remove(e)">
                Entfernen<span class="visually-hidden">: {{ e.title }}</span>
              </AppButton>
            </div>
          </li>
        </ul>
        <AppButton variant="ghost" class="add" @click="openAdd(date, meal.id)">
          + Einplanen<span class="visually-hidden">: {{ dayLabel(date) }}, {{ meal.name }}</span>
        </AppButton>
      </section>
    </li>
  </ol>

  <section
    v-if="doc"
    class="pool"
    aria-labelledby="pool-title"
    @dragover.prevent
    @drop.prevent="onDrop($event, undefined)"
  >
    <h2 id="pool-title">Ideen-Pool</h2>
    <p class="muted">
      Gerichte ohne festen Tag. Zum Einplanen auf einen Tag ziehen oder „Verschieben“ wählen.
    </p>
    <ul class="entries">
      <li
        v-for="e in pool"
        :key="e.id"
        class="entry"
        draggable="true"
        @dragstart="onDragStart($event, e)"
      >
        <div class="entry__title">{{ e.title }}</div>
        <div class="entry__actions">
          <AppButton variant="ghost" @click="openMove(e)">
            Einplanen<span class="visually-hidden">: {{ e.title }}</span>
          </AppButton>
          <AppButton variant="ghost" @click="remove(e)">
            Entfernen<span class="visually-hidden">: {{ e.title }}</span>
          </AppButton>
        </div>
      </li>
    </ul>
    <AppButton @click="openAdd('')">Idee hinzufügen</AppButton>
  </section>

  <details v-if="doc" class="settings">
    <summary>Mahlzeiten anpassen</summary>
    <form class="inline" @submit.prevent="saveMeals">
      <AppTextField
        :model-value="mealsText ?? meals.map((m) => m.name).join(', ')"
        label="Mahlzeiten"
        hint="mit Komma getrennt, z. B. „Mittagessen, Abendessen“"
        maxlength="200"
        @update:model-value="(v: string) => (mealsText = v)"
      />
      <AppButton type="submit">Speichern</AppButton>
    </form>
  </details>

  <AppDialog
    :open="!!adding"
    title="Einplanen"
    @update:open="(v: boolean) => !v && (adding = undefined)"
  >
    <form v-if="adding" id="add-form" class="stack" @submit.prevent="saveAdd">
      <AppTextField
        v-model="adding.title"
        label="Rezept oder Gericht"
        list="plan-recipes"
        autocomplete="off"
        maxlength="120"
      />
      <datalist id="plan-recipes">
        <option v-for="r in recipeOptions" :key="r.key" :value="r.title">
          {{ r.catalog ? 'Katalog' : ownRecipeKeys.has(r.key) ? 'eigenes Rezept' : '' }}
        </option>
      </datalist>
      <div class="row">
        <div class="field">
          <label for="add-date">Tag</label>
          <input id="add-date" v-model="adding.date" type="date" />
        </div>
        <div class="field">
          <label for="add-meal">Mahlzeit</label>
          <select id="add-meal" v-model="adding.meal">
            <option v-for="m in meals" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
        </div>
      </div>
      <AppTextField
        v-model="adding.servings"
        label="Portionen"
        hint="leer = wie im Rezept"
        inputmode="decimal"
        maxlength="6"
      />
      <AppTextField v-model="adding.note" label="Notiz" maxlength="200" />
    </form>
    <template #actions>
      <AppButton @click="adding = undefined">Abbrechen</AppButton>
      <AppButton type="submit" form="add-form" variant="primary" :disabled="!adding?.title.trim()"
        >Einplanen</AppButton
      >
    </template>
  </AppDialog>

  <AppDialog
    :open="!!moving"
    :title="`„${moving?.title ?? ''}“ verschieben`"
    @update:open="(v: boolean) => !v && (moving = undefined)"
  >
    <form v-if="moving" id="move-form" class="stack" @submit.prevent="saveMove">
      <div class="row">
        <div class="field">
          <label for="move-date">Tag</label>
          <input id="move-date" v-model="moving.date" type="date" />
        </div>
        <div class="field">
          <label for="move-meal">Mahlzeit</label>
          <select id="move-meal" v-model="moving.meal">
            <option v-for="m in meals" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
        </div>
      </div>
      <p class="muted">Ohne Tag landet der Eintrag im Ideen-Pool.</p>
    </form>
    <template #actions>
      <AppButton @click="moving && ((moving.date = ''), saveMove())">In den Ideen-Pool</AppButton>
      <AppButton type="submit" form="move-form" variant="primary">Übernehmen</AppButton>
    </template>
  </AppDialog>

  <AppDialog
    :open="!!editing"
    title="Eintrag ändern"
    @update:open="(v: boolean) => !v && (editing = undefined)"
  >
    <form v-if="editing" id="edit-form" class="stack" @submit.prevent="saveEdit">
      <AppTextField v-model="editing.title" label="Titel" maxlength="120" />
      <AppTextField
        v-model="editing.servings"
        label="Portionen"
        inputmode="decimal"
        maxlength="6"
      />
      <AppTextField v-model="editing.note" label="Notiz" maxlength="200" />
    </form>
    <template #actions>
      <AppButton @click="editing = undefined">Abbrechen</AppButton>
      <AppButton type="submit" form="edit-form" variant="primary">Speichern</AppButton>
    </template>
  </AppDialog>

  <AppDialog
    :open="!!pending"
    title="Einkaufsliste anpassen?"
    @update:open="(v: boolean) => !v && (pending = undefined)"
  >
    <template v-if="pending">
      <p>{{ pending.text }} betrifft offene Einträge der Einkaufsliste:</p>
      <ul>
        <li v-for="c in pending.changes" :key="c.itemId">
          <strong>{{ c.name }}</strong>: {{ c.before || '–' }} →
          {{ c.after === null ? 'entfernen' : c.after || '–' }}
        </li>
      </ul>
    </template>
    <template #actions>
      <AppButton @click="confirmPending(false)">Liste so lassen</AppButton>
      <AppButton variant="primary" @click="confirmPending(true)">Liste anpassen</AppButton>
    </template>
  </AppDialog>

  <AppDialog
    :open="!!cooked"
    title="Guten Appetit!"
    @update:open="(v: boolean) => !v && (cooked = undefined)"
  >
    <p v-if="cooked">„{{ cooked.title }}“ ist als gekocht eingetragen.</p>
    <template #actions>
      <RouterLink v-if="cooked?.to" class="btn-link" :to="cooked.to">Bewerten</RouterLink>
      <AppButton variant="primary" @click="cooked = undefined">Fertig</AppButton>
    </template>
  </AppDialog>

  <ShoppingPreview
    v-if="spaceId && preview"
    v-model:open="preview"
    :space-id="spaceId"
    :sources="weekSources"
    :title="`Woche ${weekLabel}`"
  />
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-3);
  margin-bottom: var(--space-4);
}
.week {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-right: auto;
}
.days {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
@media (min-width: 64rem) {
  .days {
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
  }
}
.day {
  padding: var(--space-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}
.day--today {
  border: 2px solid var(--primary);
}
.day h2 {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-md);
}
.meal h3 {
  margin: var(--space-2) 0 var(--space-1);
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}
.entries {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.entry {
  padding: var(--space-2);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg);
  cursor: grab;
}
.entry--done .entry__title {
  color: var(--text-muted);
}
.entry__title {
  font-weight: 600;
}
.entry__note {
  margin: var(--space-1) 0 0;
}
.entry__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-1);
  margin-top: var(--space-1);
}
.entry__actions :deep(button) {
  min-height: 2.25rem;
  padding: 0 var(--space-2);
  font-size: var(--font-size-sm);
}
.cook-now {
  display: inline-flex;
  align-items: center;
  min-height: 2.25rem;
  padding: 0 var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--font-size-sm);
  font-weight: 600;
  text-decoration: none;
}
.badge {
  padding: 0 var(--space-2);
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-strong);
  font-size: var(--font-size-sm);
  font-weight: 400;
}
.badge--today {
  border-color: var(--primary);
  background: var(--primary);
  color: var(--on-primary);
}
.pool {
  margin-top: var(--space-6);
}
.settings {
  margin-top: var(--space-6);
}
.muted {
  color: var(--text-muted);
}
.stack {
  display: grid;
  gap: var(--space-3);
}
.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}
.inline {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-2);
}
.inline > :first-child {
  flex: 1 1 16rem;
}
.field {
  display: grid;
  gap: var(--space-1);
}
.field label {
  font-weight: 600;
}
select,
input[type='date'] {
  min-height: var(--touch-target);
  padding: 0 var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
}
.btn-link {
  display: inline-flex;
  align-items: center;
  min-height: var(--touch-target);
  padding: 0 var(--space-4);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  color: var(--text);
  font-weight: 600;
  text-decoration: none;
}
</style>
