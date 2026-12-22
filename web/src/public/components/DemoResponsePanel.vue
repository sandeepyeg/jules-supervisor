<script setup lang="ts">
import { computed } from 'vue';
import type { DemoCandidate } from '../demoMachine';

const props = defineProps<{ candidate: DemoCandidate }>();
const corrected = computed(() => props.candidate.corrected);
</script>

<template>
  <div class="demo-response-panel">
    <div class="demo-response-code">
      <pre class="sample-response" tabindex="0" aria-label="Sample response body">{
  "permitType": "residential"<template v-if="corrected">,
  <span class="field-added">"contactPreference": "{{ candidate.preference }}"</span></template>
}</pre>
      <p v-if="!corrected" class="demo-missing"><strong>Missing required contactPreference</strong></p>
    </div>
    <div class="demo-response-explanation">
      <p v-if="!corrected">
        <strong>The proposed change is incomplete.</strong>
        <code>src/form.js</code> accepts a contact preference but still returns only <code>permitType</code>;
        the response fixture still matches the base output. A passing ordinary test would miss this contract gap.
        Updating only the fixture would not prove the application behaviour was corrected.
      </p>
      <p v-else>
        <strong>Application and fixture now agree.</strong>
        <code>src/form.js</code> returns <code>contactPreference: "{{ candidate.preference }}"</code>,
        and <code>fixtures/api-responses.json</code> records the same response. Updating only the fixture would not prove
        the application behaviour was corrected.
      </p>
    </div>
  </div>
</template>
