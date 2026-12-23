<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { DemoDiffFile } from '../scenario';
import { parseUnifiedDiff } from '../diff';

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
const parsedDiff = computed(() => parseUnifiedDiff(selectedFile.value?.diff || ''));
const fileStats = computed(() => {
  const stats: Record<string, { additions: number; deletions: number }> = {};
  for (const file of props.files) {
    if (file.binary || !file.diff) continue;
    const parsed = parseUnifiedDiff(file.diff);
    stats[file.path] = { additions: parsed.additions, deletions: parsed.deletions };
  }
  return stats;
});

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
          <span class="file-button-main">
            <span class="file-button-path">{{ file.path }}</span>
            <span v-if="file.binary" class="tag">Binary</span>
            <span v-else-if="!file.diff" class="tag">No text diff</span>
          </span>
          <span v-if="fileStats[file.path]" class="file-stats" aria-label="Line changes">
            <span class="diff-stat-add">+{{ fileStats[file.path].additions }}</span>
            <span class="diff-stat-del">−{{ fileStats[file.path].deletions }}</span>
          </span>
        </button>
      </li>
    </ul>
    <section class="diff-panel demo-diff-panel" aria-live="polite">
      <div class="diff-toolbar">
        <h4 :title="selectedFile?.path">{{ selectedFile?.path || 'Changed files' }}</h4>
        <div class="diff-toolbar-actions">
          <span v-if="!selectedFile?.binary && selectedFile?.diff" class="file-stats diff-summary-badges" aria-label="Selected file line changes">
            <span class="diff-stat-add">+{{ parsedDiff.additions }}</span>
            <span class="diff-stat-del">−{{ parsedDiff.deletions }}</span>
          </span>
          <span class="tag">Fictional candidate</span>
        </div>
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
      <div
        v-else
        class="diff-output diff-viewer"
        tabindex="0"
        role="region"
        :aria-label="`Demo diff for ${selectedFile?.path}`"
      >
        <div class="diff-viewer-scroll">
          <template v-for="(row, rowIndex) in parsedDiff.rows" :key="rowIndex">
            <div v-if="row.kind === 'meta'" class="diff-row diff-row-meta">
              <code>{{ row.text }}</code>
            </div>
            <div v-else class="diff-row" :class="`diff-row-${row.kind}`">
              <span class="diff-lineno diff-lineno-old" aria-hidden="true">{{ row.oldLine ?? '' }}</span>
              <span class="diff-lineno diff-lineno-new" aria-hidden="true">{{ row.newLine ?? '' }}</span>
              <span class="diff-marker" aria-hidden="true">{{ row.marker }}</span>
              <span class="diff-code">{{ row.text || ' ' }}</span>
            </div>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>
