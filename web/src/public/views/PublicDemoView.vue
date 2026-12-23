<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { demoScenario } from '../scenario';
import { demoStageFromQuery } from '../demoMachine';
import WorkflowExplorer from '../components/WorkflowExplorer.vue';

const route = useRoute();
const initialStage = computed(() => demoStageFromQuery(route.query.stage));
</script>

<template>
  <div class="page public-demo">
    <header class="page-header demo-page-header">
      <p class="eyebrow">Interactive demo · fictional task</p>
      <h1>{{ demoScenario.title }}</h1>
      <p class="lead">{{ demoScenario.repositoryLabel }} · {{ demoScenario.instructions }}</p>
    </header>

    <WorkflowExplorer mode="full" :initial-stage="initialStage" sync-query />
  </div>
</template>
