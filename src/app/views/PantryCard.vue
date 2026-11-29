<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import type * as Y from 'yjs'
import { addPantryItem, getPantry, removePantryItem } from '@/core/base'
import AppButton from '@/ui/components/AppButton.vue'
import AppCard from '@/ui/components/AppCard.vue'
import AppTextField from '@/ui/components/AppTextField.vue'
import { catalogNames } from '../catalog'

/** Grundvorräte „immer im Haus“ (plan/05-phase-3-planung.md, 3.6). */
const props = defineProps<{ doc: Y.Doc; version: number }>()
const items = computed(() => (props.version, getPantry(props.doc)))
const name = ref('')
const SUGGESTED = ['Salz', 'Pfeffer', 'Zucker', 'Mehl', 'Olivenöl', 'Rapsöl', 'Essig', 'Senf']

function add(value = name.value) {
  if (!value.trim()) return
  addPantryItem(props.doc, value)
  name.value = ''
}
</script>

<template>
  <AppCard>
    <h2>Immer im Haus</h2>
    <p class="muted">
      Diese Zutaten werden beim Übernehmen von Rezepten auf die Einkaufsliste nicht vorausgewählt.
    </p>
    <ul v-if="items.length" class="chips">
      <li v-for="i in items" :key="i">
        {{ i }}
        <AppButton variant="ghost" @click="removePantryItem(doc, i)">
          ×<span class="visually-hidden"> {{ i }} entfernen</span>
        </AppButton>
      </li>
    </ul>
    <p v-else class="suggest">
      Vorschläge:
      <AppButton v-for="s in SUGGESTED" :key="s" variant="ghost" @click="add(s)"
        >+ {{ s }}</AppButton
      >
    </p>
    <form class="add" @submit.prevent="add()">
      <AppTextField
        v-model="name"
        label="Zutat hinzufügen"
        list="pantry-names"
        autocomplete="off"
        maxlength="60"
      />
      <datalist id="pantry-names">
        <option v-for="n in catalogNames()" :key="n" :value="n" />
      </datalist>
      <AppButton type="submit" :disabled="!name.trim()">Hinzufügen</AppButton>
    </form>
  </AppCard>
</template>

<style scoped>
.muted {
  color: var(--text-muted);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0 0 var(--space-3);
  padding: 0;
  list-style: none;
}
.chips li {
  display: inline-flex;
  align-items: center;
  padding-left: var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-pill);
}
.chips :deep(button) {
  min-height: 2.25rem;
  padding: 0 var(--space-2);
}
.suggest {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-1);
}
.add {
  display: flex;
  align-items: flex-end;
  gap: var(--space-2);
}
.add > :first-child {
  flex: 1;
}
</style>
