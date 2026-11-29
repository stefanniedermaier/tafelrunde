<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script setup lang="ts">
import { computed, ref, shallowRef, toRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  type ProposedLine,
  type RecipeSource,
  type SubRecipeChoice,
  amountsToFields,
  applyLines,
  collectLines,
  createList,
  fieldsToAmount,
  formatSources,
  getLists,
  isInPantry,
  lockItem,
} from '@/core'
import AppButton from '@/ui/components/AppButton.vue'
import AppDialog from '@/ui/components/AppDialog.vue'
import { catalogIndex } from '../catalog'
import { useRecipes } from '../recipes/recipe-store'
import { useSpace } from '../workspace/use-space'
import { workspace } from '../workspace/use-workspace'

/**
 * Vorschau vor dem Übernehmen in die Einkaufsliste (plan/05-phase-3-planung.md, 3.3–3.6):
 * Einträge abwählen, Mengen anpassen, Unterrezepte klären, Grundvorräte abgewählt.
 */
const props = defineProps<{ spaceId: string; sources: RecipeSource[]; title: string }>()
const open = defineModel<boolean>('open', { default: false })
const router = useRouter()
const { index } = useRecipes()
const { doc, version } = useSpace(toRef(props, 'spaceId'))

const choices = ref(new Map<string, SubRecipeChoice>())
const collected = computed(() => {
  void version.value
  return collectLines(index.value, props.sources, {
    catalog: catalogIndex(),
    isPantry: (name) => (doc.value ? isInPantry(doc.value, name) : false),
    subRecipes: choices.value,
  })
})

/** Bearbeitbare Zeilen; beim Öffnen und bei geänderten Unterrezept-Entscheidungen neu. */
interface Row {
  line: ProposedLine
  selected: boolean
  quantity: string
  edited: boolean
  /** Von Hand an- oder abgewählt – bleibt bei Neuberechnung erhalten. */
  touched: boolean
}
const rows = shallowRef<Row[]>([])
watch(
  [collected, open],
  () => {
    if (!open.value) return
    const previous = new Map(rows.value.map((r) => [r.line.key, r]))
    rows.value = collected.value.lines
      .map((line) => {
        const prev = previous.get(line.key)
        const fields = amountsToFields(line.amounts)
        return {
          line,
          selected: prev?.touched ? prev.selected : line.selected,
          touched: prev?.touched ?? false,
          quantity: prev?.edited
            ? prev.quantity
            : [fields.quantity, fields.unit].filter(Boolean).join(' '),
          edited: prev?.edited ?? false,
        }
      })
      .sort(
        (a, b) =>
          Number(a.line.pantry) - Number(b.line.pantry) ||
          a.line.name.localeCompare(b.line.name, 'de'),
      )
  },
  { immediate: true },
)

function setChoice(key: string, choice: SubRecipeChoice) {
  const next = new Map(choices.value)
  next.set(key, choice)
  choices.value = next
}

function toggle(row: Row, selected: boolean) {
  rows.value = rows.value.map((r) => (r === row ? { ...r, selected, touched: true } : r))
}
function edit(row: Row, quantity: string) {
  rows.value = rows.value.map((r) => (r === row ? { ...r, quantity, edited: true } : r))
}

const lists = computed(() => (version.value, doc.value ? getLists(doc.value) : []))
const target = ref<string>('')
watch(
  lists,
  (l) => {
    if (!l.some((x) => x.id === target.value)) target.value = l[0]?.id ?? ''
  },
  { immediate: true },
)
const selectedCount = computed(() => rows.value.filter((r) => r.selected).length)

async function apply() {
  const d = doc.value
  if (!d) return
  const ws = await workspace()
  const listId = target.value || createList(d, 'Einkaufsliste')
  const chosen = rows.value.filter((r) => r.selected)
  const lines = chosen.map((r) => {
    if (!r.edited) return r.line
    const amount = fieldsToAmount(r.quantity, '')
    return { ...r.line, amounts: amount ? [amount] : [] }
  })
  const ids = applyLines(d, listId, lines, ws.profile?.deviceId ?? '', catalogIndex())
  // In der Vorschau geänderte Mengen gelten als von Hand festgelegt.
  chosen.forEach((r, i) => r.edited && ids[i] && lockItem(d, ids[i]))
  open.value = false
  await router.push({ name: 'list', params: { spaceId: props.spaceId, listId } })
}
</script>

<template>
  <AppDialog v-model:open="open" :title="`Auf die Einkaufsliste: ${title}`">
    <div class="preview">
      <fieldset v-for="sub in collected.subRecipes" :key="sub.key" class="sub">
        <legend>
          „{{ sub.title }}“ schon vorhanden?
          <span class="muted">(für {{ sub.usedBy.join(', ') }})</span>
        </legend>
        <label>
          <input
            type="radio"
            :name="`sub-${sub.key}`"
            :checked="(choices.get(sub.key) ?? 'resolve') === 'resolve'"
            @change="setChoice(sub.key, 'resolve')"
          />
          Nein – Zutaten einkaufen
        </label>
        <label>
          <input
            type="radio"
            :name="`sub-${sub.key}`"
            :checked="choices.get(sub.key) === 'omit'"
            @change="setChoice(sub.key, 'omit')"
          />
          Ja – weglassen
        </label>
        <label>
          <input
            type="radio"
            :name="`sub-${sub.key}`"
            :checked="choices.get(sub.key) === 'item'"
            @change="setChoice(sub.key, 'item')"
          />
          Fertig kaufen – als ein Posten
        </label>
      </fieldset>

      <p v-if="!rows.length" class="muted">Keine Zutaten gefunden.</p>
      <ul class="rows">
        <li v-for="row in rows" :key="row.line.key" :class="{ off: !row.selected }">
          <input
            :id="`row-${row.line.key}`"
            type="checkbox"
            :checked="row.selected"
            @change="toggle(row, ($event.target as HTMLInputElement).checked)"
          />
          <label :for="`row-${row.line.key}`" class="name">
            {{ row.line.name }}
            <span v-if="row.line.pantry" class="badge">immer im Haus</span>
            <span v-if="row.line.optional" class="badge">optional</span>
            <small class="muted">{{
              formatSources(row.line.contributions.map((c) => c.label))
            }}</small>
          </label>
          <input
            class="qty"
            :value="row.quantity"
            :aria-label="`Menge für ${row.line.name}`"
            inputmode="decimal"
            maxlength="40"
            @input="edit(row, ($event.target as HTMLInputElement).value)"
          />
        </li>
      </ul>
      <p v-if="rows.some((r) => r.edited)" class="muted">
        Geänderte Mengen passt Tafelrunde später nicht mehr automatisch an.
      </p>

      <div class="field">
        <label for="preview-list">Liste</label>
        <select id="preview-list" v-model="target">
          <option v-for="l in lists" :key="l.id" :value="l.id">{{ l.name }}</option>
          <option value="">Neue Liste „Einkaufsliste“</option>
        </select>
      </div>
    </div>
    <template #actions>
      <AppButton @click="open = false">Abbrechen</AppButton>
      <AppButton variant="primary" :disabled="!selectedCount" @click="apply">
        {{ selectedCount }} übernehmen
      </AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.preview {
  display: grid;
  gap: var(--space-4);
  max-height: min(60vh, 36rem);
  overflow-y: auto;
}
.sub {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
}
.sub legend {
  font-weight: 600;
}
.sub label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 2rem;
}
.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}
.rows li {
  display: grid;
  grid-template-columns: auto 1fr 7rem;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--touch-target);
  border-bottom: 1px solid var(--border);
}
.rows li.off .name {
  color: var(--text-muted);
}
.rows input[type='checkbox'] {
  width: 1.375rem;
  height: 1.375rem;
  accent-color: var(--primary);
}
.name {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--space-2);
}
.name small {
  flex-basis: 100%;
}
.qty {
  min-height: 2.25rem;
  min-width: 0;
  padding: 0 var(--space-2);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  text-align: right;
}
.badge {
  padding: 0 var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--bg);
  border: 1px solid var(--border-strong);
  font-size: var(--font-size-sm);
}
.muted {
  color: var(--text-muted);
}
.field {
  display: grid;
  gap: var(--space-1);
}
.field label {
  font-weight: 600;
}
select {
  min-height: var(--touch-target);
  padding: 0 var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
}
</style>
