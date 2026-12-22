import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../..');
const assetsRoot = path.join(repoRoot, 'docs/design/assets');
const publicAssetsRoot = path.join(repoRoot, 'web/src/public/assets');
const fontsRoot = path.join(publicAssetsRoot, 'fonts');
const sourceFontsRoot = path.join(assetsRoot, 'fonts');

function svgFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return svgFiles(full);
    return entry.name.endsWith('.svg') ? [full] : [];
  });
}

describe('Brand and visual asset integrity', () => {
  it('keeps all original brand SVGs, web distribution copies and workflow illustration consistent', () => {
    const brandDir = path.join(assetsRoot, 'brand');
    for (const file of ['mark.svg', 'mark-light.svg', 'mark-mono.svg', 'wordmark.svg', 'workflow.svg', 'icon-concept.png']) {
      expect(fs.existsSync(path.join(brandDir, file)), file).toBe(true);
    }
    const primaryMark = fs.readFileSync(path.join(brandDir, 'mark.svg'), 'utf8');
    expect(primaryMark).toContain('fill="#214237"');
    expect(primaryMark).toContain('fill="#2F5D50"');
    expect(primaryMark).not.toContain('#B8E195');
    const reversedMark = fs.readFileSync(path.join(brandDir, 'mark-light.svg'), 'utf8');
    expect(reversedMark).toContain('fill="#FFFFFF"');
    expect(reversedMark).toContain('fill="#E3EFE9"');
    expect(reversedMark).not.toContain('#B8E195');
    const copies: Array<[string, string]> = [
      ['brand-mark.svg', 'brand/mark.svg'],
      ['workflow.svg', 'brand/workflow.svg'],
      ['plus.svg', 'icons/lucide/plus.svg'],
      ['file-diff.svg', 'icons/lucide/file-diff.svg'],
      ['list-checks.svg', 'icons/lucide/list-checks.svg'],
      ['git-pull-request.svg', 'icons/lucide/git-pull-request.svg'],
      ['play.svg', 'icons/lucide/play.svg'],
      ['refresh-cw.svg', 'icons/lucide/refresh-cw.svg'],
      ['arrow-right.svg', 'icons/lucide/arrow-right.svg'],
      ['circle-check.svg', 'icons/lucide/circle-check.svg'],
      ['lucide-LICENSE.txt', 'icons/lucide/LICENSE']
    ];
    for (const [target, source] of copies) {
      const targetPath = path.join(publicAssetsRoot, target);
      const sourcePath = path.join(assetsRoot, source);
      expect(fs.existsSync(targetPath), `${target} exists`).toBe(true);
      expect(fs.readFileSync(targetPath, 'utf8'), `${target} matches source`).toBe(fs.readFileSync(sourcePath, 'utf8'));
    }
  });

  it('parses all 21 source SVGs as safe local XML without scripts, handlers or external resources', () => {
    const files = svgFiles(assetsRoot);
    expect(files).toHaveLength(21);
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      const document = new DOMParser().parseFromString(source, 'image/svg+xml');
      expect(document.querySelector('parsererror'), path.relative(assetsRoot, file)).toBeNull();
      expect(document.querySelectorAll('script, foreignObject, image, iframe, object, embed'), file).toHaveLength(0);
      for (const element of Array.from(document.getElementsByTagName('*'))) {
        for (const attribute of Array.from(element.attributes)) {
          expect(attribute.name.toLowerCase().startsWith('on'), `${file}:${attribute.name}`).toBe(false);
          if (attribute.name.toLowerCase() === 'href' || attribute.name.toLowerCase() === 'xlink:href') {
            expect(attribute.value, `${file}:${attribute.name}`).not.toMatch(/^(?:https?:|javascript:|data:)/i);
          }
          if (attribute.name.toLowerCase() === 'style') {
            expect(attribute.value, `${file}:style`).not.toMatch(/url\s*\(|@import/i);
          }
        }
        expect(element.getAttribute('src'), `${file}:src`).toBeNull();
      }
    }
  });

  it('pins the Lucide source commit, bundles every manifest icon and preserves the complete license notices', () => {
    const lucideDir = path.join(assetsRoot, 'icons/lucide');
    const manifest = JSON.parse(fs.readFileSync(path.join(lucideDir, 'source.json'), 'utf8'));
    expect(manifest.source).toBe('https://github.com/lucide-icons/lucide');
    expect(manifest.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(manifest.icons).toHaveLength(16);
    const files = fs.readdirSync(lucideDir).filter(file => file.endsWith('.svg')).map(file => file.replace(/\.svg$/, '')).sort();
    expect([...manifest.icons].sort()).toEqual(files);
    for (const icon of manifest.icons) {
      expect(fs.existsSync(path.join(lucideDir, `${icon}.svg`)), icon).toBe(true);
    }
    const license = fs.readFileSync(path.join(lucideDir, 'LICENSE'), 'utf8');
    expect(license).toContain('ISC License');
    expect(license).toContain('Copyright (c) 2026 Lucide Icons and Contributors');
    expect(license).toContain('The following Lucide icons are derived from the Feather project:');
    expect(license).toContain('The MIT License (MIT)');
    expect(license).toContain('Copyright (c) 2013-present Cole Bemis');
    expect(license).toContain('Permission is hereby granted, free of charge');
    expect(license).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
    expect(fs.readFileSync(path.join(publicAssetsRoot, 'lucide-LICENSE.txt'), 'utf8')).toBe(license);
  });

  it('bundles pinned local fonts with matching sizes/checksums and complete OFL notices', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(fontsRoot, 'source.json'), 'utf8'));
    expect(manifest.distribution).toContain('no runtime CDN');
    expect(manifest.packages).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: '@fontsource/poppins', version: '5.3.1' }),
      expect.objectContaining({ name: '@fontsource/ibm-plex-mono', version: '5.3.2' })
    ]));
    expect(manifest.files).toHaveLength(12);
    for (const entry of manifest.files) {
      const filePath = path.join(fontsRoot, entry.file);
      expect(fs.existsSync(filePath), entry.file).toBe(true);
      const contents = fs.readFileSync(filePath);
      expect(contents.length, entry.file).toBe(entry.bytes);
      expect(crypto.createHash('sha256').update(contents).digest('hex'), entry.file).toBe(entry.sha256);
    }
    const css = fs.readFileSync(path.join(fontsRoot, 'fonts.css'), 'utf8');
    const urls = Array.from(new Set(Array.from(css.matchAll(/url\('([^']+)'\)/g)).map(match => match[1])));
    expect(urls).toHaveLength(12);
    expect(urls.every(url => url.startsWith('./') && fs.existsSync(path.join(fontsRoot, url.slice(2))))).toBe(true);
    expect(css).not.toMatch(/https?:\/\//);
    expect(css.match(/font-family:\s*'Poppins'/g)?.length).toBe(10);
    expect(css.match(/font-family:\s*'IBM Plex Mono'/g)?.length).toBe(2);
    expect(css).toContain("font-display: swap");
    const poppinsLicense = fs.readFileSync(path.join(fontsRoot, 'Poppins-OFL.txt'), 'utf8');
    const ibmLicense = fs.readFileSync(path.join(fontsRoot, 'IBM-Plex-Mono-OFL.txt'), 'utf8');
    const combined = fs.readFileSync(path.join(fontsRoot, 'licenses.txt'), 'utf8');
    expect(poppinsLicense).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(ibmLicense).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(combined).toContain(poppinsLicense.trim());
    expect(combined).toContain(ibmLicense.trim());
    expect(fs.readFileSync(path.join(repoRoot, 'web/src/styles.css'), 'utf8')).toContain("@import './public/assets/fonts/fonts.css';");
    expect(fs.readFileSync(path.join(repoRoot, 'web/index.html'), 'utf8')).toContain('href="/src/public/assets/fonts/licenses.txt"');
    const sourceFontFiles = fs.readdirSync(sourceFontsRoot).filter(name => fs.statSync(path.join(sourceFontsRoot, name)).isFile()).sort();
    const webFontFiles = fs.readdirSync(fontsRoot).filter(name => fs.statSync(path.join(fontsRoot, name)).isFile()).sort();
    expect(webFontFiles).toEqual(sourceFontFiles);
    for (const name of sourceFontFiles) {
      expect(fs.readFileSync(path.join(fontsRoot, name)).equals(fs.readFileSync(path.join(sourceFontsRoot, name))), name).toBe(true);
    }
  });

  it('asset board references only local files and no scripts', () => {
    const preview = fs.readFileSync(path.join(assetsRoot, 'preview.html'), 'utf8');
    expect(preview).not.toMatch(/<script|https?:\/\//i);
    const sources = Array.from(preview.matchAll(/(?:src|href)="([^"]+)"/g)).map(match => match[1]);
    expect(sources.length).toBeGreaterThanOrEqual(10);
    for (const source of sources) {
      if (source.startsWith('#')) continue;
      expect(fs.existsSync(path.resolve(assetsRoot, source)), source).toBe(true);
    }
  });
});
