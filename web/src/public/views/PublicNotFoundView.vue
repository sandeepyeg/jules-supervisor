<script setup lang="ts">
import { RouterLink } from 'vue-router';
</script>

<template>
  <div class="page not-found">
    <p class="eyebrow">Page not found</p>
    <h1>That page isn’t here</h1>
    <p class="lead">Check the address or use one of these links.</p>
    <div class="button-row">
      <RouterLink class="button primary" to="/">Home</RouterLink>
      <RouterLink class="button" to="/demo/">Demo</RouterLink>
      <RouterLink class="button" to="/docs/">Docs</RouterLink>
    </div>
  </div>
</template>
