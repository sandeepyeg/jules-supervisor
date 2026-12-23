<script setup lang="ts">
const props = withDefaults(defineProps<{
  id: string;
  pageIndex: number;
  pageCount: number;
  pageSize: number;
  pageSizeOptions: number[];
  rangeLabel: string;
  sizeLabel?: string;
  loading?: boolean;
  label?: string;
}>(), {
  sizeLabel: 'Rows per page',
  loading: false,
  label: 'Pagination'
});

const emit = defineEmits<{
  (event: 'update:pageIndex', value: number): void;
  (event: 'update:pageSize', value: number): void;
}>();

function goToPage(index: number) {
  if (props.loading) return;
  const clamped = Math.max(0, Math.min(index, Math.max(0, props.pageCount - 1)));
  if (clamped === props.pageIndex) return;
  emit('update:pageIndex', clamped);
}

function changePageSize(event: Event) {
  const value = Number((event.target as HTMLSelectElement).value);
  if (!props.pageSizeOptions.includes(value) || value === props.pageSize) return;
  emit('update:pageSize', value);
}
</script>

<template>
  <div class="pagination-bar" :aria-label="label">
    <div class="pagination-summary">
      <span class="subtle pagination-range">{{ rangeLabel }}</span>
      <label class="activity-page-size" :for="id">
        {{ sizeLabel }}
        <select :id="id" :value="pageSize" :disabled="loading" @change="changePageSize">
          <option v-for="size in pageSizeOptions" :key="size" :value="size">{{ size }}</option>
        </select>
      </label>
    </div>
    <div class="pagination-controls">
      <button type="button" class="button" :disabled="loading || pageIndex <= 0" @click="goToPage(pageIndex - 1)">← Previous</button>
      <span class="page-indicator" aria-live="polite">Page {{ pageIndex + 1 }} of {{ pageCount }}</span>
      <button type="button" class="button" :disabled="loading || pageIndex >= pageCount - 1" @click="goToPage(pageIndex + 1)">Next →</button>
    </div>
  </div>
</template>
