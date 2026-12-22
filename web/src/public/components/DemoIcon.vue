<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ src: string }>();
const iconStyle = computed(() => ({ '--demo-icon-url': `url("${props.src}")` }));
</script>

<template>
  <span class="demo-icon" :style="iconStyle" aria-hidden="true"></span>
</template>
