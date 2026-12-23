import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { getPublicationPolicy } from './publicationPolicy.js';

const MAX_FILES = 400;
const MAX_BRANCHES = 50;
const MAX_COMMITS = 12;

function gitLines(sourceDir, args, max = 100) {
  try {
    const output = execFileSync('git', ['-C', sourceDir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024
    });
    return String(output || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, max);
  } catch {
    return [];
  }
}

export async function buildRepositorySourceOptions({ repositoryId, env = process.env } = {}) {
  const mirrorRaw = env.AGENT_REPOSITORY_SOURCE_DIR || '';
  const mirror = mirrorRaw && path.isAbsolute(mirrorRaw) ? path.resolve(mirrorRaw) : null;
  const policy = await getPublicationPolicy(repositoryId);
  const allowedBaseBranches = policy?.allowedBaseBranches || [];
  const defaultBaseBranch = allowedBaseBranches[0] || null;
  if (!mirror || !fs.existsSync(mirror) || !fs.statSync(mirror).isDirectory()) {
    return {
      mirrorAvailable: false,
      defaultBaseBranch,
      defaultBaseCommit: null,
      branches: defaultBaseBranch ? [defaultBaseBranch] : [],
      commits: [],
      files: [],
      checkProfiles: []
    };
  }

  const branchLines = gitLines(mirror, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin'], MAX_BRANCHES)
    .filter(name => !name.endsWith('/HEAD'))
    .map(name => name.replace(/^origin\//, ''))
    .filter((name, index, list) => list.indexOf(name) === index);

  const branches = [...new Set([
    ...(defaultBaseBranch ? [defaultBaseBranch] : []),
    ...allowedBaseBranches,
    ...branchLines
  ])].slice(0, MAX_BRANCHES);

  const commitLines = gitLines(mirror, ['log', '-n', String(MAX_COMMITS), '--format=%H\t%s'], MAX_COMMITS);
  const commits = commitLines.map(line => {
    const [sha, ...subject] = line.split('\t');
    return { sha, subject: subject.join('\t') };
  }).filter(commit => /^[0-9a-f]{7,40}$/i.test(commit.sha));

  let defaultBaseCommit = null;
  if (defaultBaseBranch) {
    const resolved = gitLines(mirror, ['rev-parse', '--verify', `${defaultBaseBranch}^{commit}`], 1)[0] || null;
    if (resolved && /^[0-9a-f]{40}$/i.test(resolved)) defaultBaseCommit = resolved.toLowerCase();
  }

  const files = gitLines(mirror, ['ls-files'], MAX_FILES);

  const checkProfiles = [];
  const defaultId = env.AGENT_DEFAULT_CHECK_PROFILE_ID || 'node-api';
  const defaultVersion = Number(env.AGENT_DEFAULT_CHECK_PROFILE_VERSION || 1) || 1;
  checkProfiles.push({ id: defaultId, version: defaultVersion, label: `${defaultId}@${defaultVersion} (server default)` });
  if (env.AGENT_CHECK_PROFILES_JSON) {
    try {
      const raw = String(env.AGENT_CHECK_PROFILES_JSON).trim();
      const parsed = raw.startsWith('{') ? JSON.parse(raw) : JSON.parse(fs.readFileSync(raw, 'utf8'));
      for (const [key, value] of Object.entries(parsed || {})) {
        if (value && typeof value === 'object' && value.id && value.version) {
          const label = `${value.id}@${value.version}`;
          if (!checkProfiles.some(profile => profile.id === value.id && Number(profile.version) === Number(value.version))) {
            checkProfiles.push({ id: String(value.id), version: Number(value.version), label: key === label ? label : `${label}` });
          }
        }
      }
    } catch {
      // Invalid env config is reported by repository defaults; keep the default option only.
    }
  }

  return {
    mirrorAvailable: true,
    defaultBaseBranch,
    defaultBaseCommit,
    branches,
    commits,
    files,
    checkProfiles
  };
}
