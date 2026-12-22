import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';

const webRoot = path.dirname(fileURLToPath(import.meta.url));

function publicIndexHtml(): Plugin {
  let outDir = path.resolve(webRoot, 'dist-public');
  return {
    name: 'public-index-html',
    enforce: 'post',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const source = path.join(outDir, 'public-site.html');
      const target = path.join(outDir, 'index.html');
      if (fs.existsSync(source)) fs.renameSync(source, target);
    }
  };
}

export default defineConfig({
  root: webRoot,
  base: process.env.PUBLIC_BASE_PATH || './',
  plugins: [vue(), publicIndexHtml()],
  build: {
    outDir: 'dist-public',
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(webRoot, 'public-site.html')
    }
  }
});
