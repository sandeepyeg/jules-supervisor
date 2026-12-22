<script setup lang="ts">
import { computed, ref } from 'vue';
import RunReview from '../components/RunReview.vue';
import { permitDemo } from '../fixtures/permitDemo';

const selected = ref(0);
const attempt = computed(() => permitDemo.attempts[selected.value]);
</script>

<template>
  <div class="page demo-page">
    <header class="page-header">
      <p class="eyebrow">{{ permitDemo.label }}</p>
      <h1>{{ permitDemo.title }}</h1>
      <p class="lead">{{ permitDemo.description }}</p>
    </header>

    <section class="demo-controls" aria-labelledby="attempt-heading">
      <h2 id="attempt-heading">Replay attempts</h2>
      <div class="attempt-switcher" role="group" aria-label="Select recorded attempt">
        <button
          v-for="(item, index) in permitDemo.attempts"
          :key="item.label"
          type="button"
          class="button"
          :class="{ primary: selected === index }"
          :aria-pressed="selected === index"
          @click="selected = index"
        >
          {{ item.label }}
        </button>
      </div>
      <p class="subtle">
        This is a static, redacted, synthetic recorded run. It requires no model key, GitHub access, or private API.
      </p>
    </section>

    <RunReview
      :run="attempt.run"
      :events="attempt.events"
      :publication="attempt.publication"
      demo
    />
  </div>
</template>
