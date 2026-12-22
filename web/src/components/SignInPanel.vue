<script setup lang="ts">
import { ref } from 'vue';
import { session, signInPortal } from '../session';

const emit = defineEmits<{ (event: 'signed-in'): void }>();
const portalKey = ref('');
const localError = ref('');

function submit() {
  if (!portalKey.value.trim()) {
    localError.value = 'Enter the portal secret provided by your administrator.';
    return;
  }
  localError.value = '';
  signInPortal(portalKey.value);
  emit('signed-in');
}
</script>

<template>
  <section class="card auth-card" aria-labelledby="signin-heading">
    <p class="eyebrow">Private workspace</p>
    <h1 id="signin-heading">Sign in to continue</h1>
    <p class="subtle">Enter the portal secret configured for this self-hosted workspace. You’ll return to the task you opened after signing in.</p>
    <div v-if="session.authMessage || localError" class="notice error" role="alert">
      <strong>That portal secret wasn’t accepted.</strong>
      <span>{{ localError || session.authMessage }}</span>
      <details><summary>Details</summary><code>401 INVALID_PORTAL_KEY</code></details>
    </div>
    <form @submit.prevent="submit">
      <div class="field-row">
        <label for="portal-key">Portal secret</label>
        <input id="portal-key" v-model="portalKey" type="password" autocomplete="off" aria-describedby="portal-key-hint" />
        <p id="portal-key-hint" class="subtle">Stored only in this browser tab for this self-hosted session. It is not an individual user account.</p>
      </div>
      <button type="submit" class="button primary">Sign in</button>
    </form>
    <p class="subtle">Destination preserved: the private workspace screen you requested.</p>
  </section>
</template>
