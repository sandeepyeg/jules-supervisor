<script setup lang="ts">
import { computed } from 'vue';
import { parseOutcomeMarkdown } from '../outcome';

const props = defineProps<{ text?: string | null }>();
const blocks = computed(() => parseOutcomeMarkdown(props.text || ''));
</script>

<template>
  <div v-if="blocks.length" class="outcome-markdown">
    <template v-for="(block, blockIndex) in blocks" :key="blockIndex">
      <template v-if="block.type === 'heading'">
        <h3 v-if="block.level <= 2" class="outcome-md-heading">
          <span
            v-for="(token, tokenIndex) in block.tokens"
            :key="tokenIndex"
            :class="{ 'md-bold': token.bold, 'md-em': token.italic, 'md-code': token.code }"
          >{{ token.text }}</span>
        </h3>
        <h4 v-else-if="block.level === 3" class="outcome-md-heading">
          <span
            v-for="(token, tokenIndex) in block.tokens"
            :key="tokenIndex"
            :class="{ 'md-bold': token.bold, 'md-em': token.italic, 'md-code': token.code }"
          >{{ token.text }}</span>
        </h4>
        <h5 v-else class="outcome-md-heading">
          <span
            v-for="(token, tokenIndex) in block.tokens"
            :key="tokenIndex"
            :class="{ 'md-bold': token.bold, 'md-em': token.italic, 'md-code': token.code }"
          >{{ token.text }}</span>
        </h5>
      </template>

      <ol v-else-if="block.type === 'list' && block.ordered" class="outcome-md-list">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex">
          <span
            v-for="(token, tokenIndex) in item"
            :key="tokenIndex"
            :class="{ 'md-bold': token.bold, 'md-em': token.italic, 'md-code': token.code }"
          >{{ token.text }}</span>
        </li>
      </ol>

      <ul v-else-if="block.type === 'list'" class="outcome-md-list">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex">
          <span
            v-for="(token, tokenIndex) in item"
            :key="tokenIndex"
            :class="{ 'md-bold': token.bold, 'md-em': token.italic, 'md-code': token.code }"
          >{{ token.text }}</span>
        </li>
      </ul>

      <div v-else-if="block.type === 'code'" class="outcome-code-block">
        <div v-if="block.language" class="outcome-code-lang">{{ block.language }}</div>
        <pre tabindex="0"><code>{{ block.code }}</code></pre>
      </div>

      <p v-else class="outcome-md-paragraph">
        <span
          v-for="(token, tokenIndex) in block.tokens"
          :key="tokenIndex"
          :class="{ 'md-bold': token.bold, 'md-em': token.italic, 'md-code': token.code }"
        >{{ token.text }}</span>
      </p>
    </template>
  </div>
</template>
