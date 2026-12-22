import type { DemoDiffFile } from '../../src/public/scenario';

/**
 * Edge-case diff fixtures for presentational/component regressions only.
 * They intentionally stay outside the primary public sample story.
 */
export const edgeDiffFiles: DemoDiffFile[] = [
  {
    path: 'src/form.js',
    summary: 'A realistic primary diff with a long line for scroll containment checks.',
    diff: `diff --git a/src/form.js b/src/form.js
--- a/src/form.js
+++ b/src/form.js
@@ -1,3 +1,4 @@
-export function buildPermitResponse(permitType = 'residential') {
-  return { permitType };
+export function buildPermitResponse(permitType = 'residential', contactPreference = 'email', note = 'this deliberately long line checks that code panels scroll internally without widening the page layout') {
+  return { permitType, contactPreference };
 }`
  },
  {
    path: 'assets/synthetic-sample.bin',
    binary: true,
    diff: ''
  },
  {
    path: 'docs/demo-placeholder.md',
    diff: ''
  },
  {
    path: 'notes/hostile-markup.txt',
    diff: `diff --git a/notes/hostile-markup.txt b/notes/hostile-markup.txt
--- a/notes/hostile-markup.txt
+++ b/notes/hostile-markup.txt
@@ -1 +1 @@
-<script>alert('old')</script>
+<script>alert('demo')</script> <b>literal markup stays text</b>`
  }
];
