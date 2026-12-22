<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { demoScenario } from '../scenario';
import { demoStageFromQuery } from '../demoMachine';
import { SELF_HOST_URL } from '../links';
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

    <div class="public-demo-footer">
      <RouterLink class="button" to="/">Exit demo</RouterLink>
      <RouterLink class="button" to="/docs/">Docs and limits</RouterLink>
      <a class="button primary" :href="SELF_HOST_URL" rel="noopener noreferrer">Self-host on GitHub</a>
    </div>
  </div>
</template>
