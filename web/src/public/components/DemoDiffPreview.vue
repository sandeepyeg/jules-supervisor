<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { DemoDiffFile } from '../scenario';

const props = defineProps<{ files: DemoDiffFile[]; compact?: boolean }>();
const emit = defineEmits<{ (event: 'select', index: number): void }>();
const selectedIndex = ref(0);

watch(
  () => props.files,
  files => {
    if (!files.some((_, index) => index === selectedIndex.value)) selectedIndex.value = 0;
  },
  { deep: true }
);

const selectedFile = computed<DemoDiffFile | null>(() => props.files[selectedIndex.value] || null);

function selectFile(index: number) {
  selectedIndex.value = index;
  emit('select', index);
}
</script>

<template>
  <div class="demo-diff-preview" :class="{ 'is-compact': compact }">
    <ul class="diff-file-list demo-diff-files" aria-label="Changed files">
      <li v-for="(file, index) in files" :key="file.path">
        <button type="button" class="file-button" :aria-current="index === selectedIndex" @click="selectFile(index)">
          {{ file.path }}
          <span v-if="file.binary" class="tag">Binary</span>
          <span v-else-if="!file.diff" class="tag">No text diff</span>
        </button>
      </li>
    </ul>
    <section class="diff-panel demo-diff-panel" aria-live="polite">
      <div class="diff-toolbar">
        <h4>{{ selectedFile?.path || 'Changed files' }}</h4>
        <span class="tag">Fictional candidate</span>
      </div>
      <p v-if="selectedFile?.summary" class="subtle demo-diff-summary">{{ selectedFile.summary }}</p>
      <div v-if="selectedFile?.binary" class="empty-state">
        <p><strong>Binary file — preview not available</strong></p>
        <p class="subtle">The fictional file list marks this binary asset; no text diff is invented.</p>
      </div>
      <div v-else-if="!selectedFile?.diff" class="empty-state">
        <p><strong>No text diff to preview</strong></p>
        <p class="subtle">This fictional file is listed without text content. Nothing is inferred or invented.</p>
      </div>
      <pre v-else class="diff-output" tabindex="0" :aria-label="`Demo diff for ${selectedFile?.path}`">{{ selectedFile?.diff }}</pre>
    </section>
  </div>
</template>
