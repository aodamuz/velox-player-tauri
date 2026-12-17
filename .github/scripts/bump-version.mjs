import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  bumpSemver,
  classifyChangeDepth,
  compareSemver,
  formatSemver,
  parseSemver,
  readCurrentVersions,
  syncVersionFiles,
} from './version-depth.mjs';

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function tryGit(args, cwd) {
  try {
    return git(args, cwd);
  } catch {
    return '';
  }
}

function setOutput(name, value) {
  const outFile = process.env.GITHUB_OUTPUT;
  if (outFile) {
    fs.appendFileSync(outFile, `${name}=${value}\n`, 'utf8');
  }
}

function parseNumstat(raw) {
  const map = new Map();
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const additions = parts[0] === '-' ? 0 : Number(parts[0]) || 0;
    const deletions = parts[1] === '-' ? 0 : Number(parts[1]) || 0;
    const filePath = parts.slice(2).join('\t');
    map.set(filePath, { additions, deletions });
  }
  return map;
}

function parseNameStatus(raw) {
  const statusMap = new Map();
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const status = parts[0];
    const filePath = parts[parts.length - 1];
    statusMap.set(filePath, status);
  }
  return statusMap;
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const rootDir = process.cwd();

  const versions = readCurrentVersions(rootDir);
  let highest = versions.packageJson;
  for (const candidate of [versions.tauriConf, versions.cargoToml]) {
    if (compareSemver(candidate, highest) > 0) {
      highest = candidate;
    }
  }

  const allSemverTagsRaw = tryGit(
    ['tag', '-l', 'v[0-9]*.[0-9]*.[0-9]*', '--sort=-v:refname'],
    rootDir,
  );
  const semverTags = allSemverTagsRaw
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t));

  const latestTag = semverTags[0] || '';
  if (latestTag) {
    const tagVer = formatSemver(parseSemver(latestTag));
    if (compareSemver(tagVer, highest) > 0) {
      highest = tagVer;
    }
  }

  // If HEAD is already pointed to by a clean vX.Y.Z tag, do not bump again.
  const headTags = tryGit(['tag', '--points-at', 'HEAD'], rootDir)
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t));

  if (headTags.length > 0) {
    const existingTag = headTags[0];
    const existingVer = formatSemver(parseSemver(existingTag));
    console.log(`HEAD already tagged with ${existingTag}; skipping bump.`);
    setOutput('bumped', 'false');
    setOutput('bump_level', 'none');
    setOutput('version', existingVer);
    setOutput('tag_name', existingTag);
    return;
  }

  const range = latestTag ? `${latestTag}..HEAD` : 'HEAD~1..HEAD';
  const hasParent = Boolean(tryGit(['rev-parse', '--verify', 'HEAD~1'], rootDir));
  const effectiveRange = latestTag || hasParent ? range : '';

  let commitMessages = [];
  let numstatRaw = '';
  let nameStatusRaw = '';

  if (effectiveRange) {
    const logRaw = tryGit(['log', effectiveRange, '--format=%B%x1e'], rootDir);
    commitMessages = logRaw
      .split('\x1e')
      .map((s) => s.trim())
      .filter(Boolean);
    numstatRaw = tryGit(['diff', '--numstat', effectiveRange], rootDir);
    nameStatusRaw = tryGit(['diff', '--name-status', effectiveRange], rootDir);
  } else {
    const headMsg = tryGit(['log', '-1', '--format=%B'], rootDir);
    if (headMsg) commitMessages = [headMsg];
    numstatRaw = tryGit(['show', '--numstat', '--format=', 'HEAD'], rootDir);
    nameStatusRaw = tryGit(['show', '--name-status', '--format=', 'HEAD'], rootDir);
  }

  const numMap = parseNumstat(numstatRaw);
  const statusMap = parseNameStatus(nameStatusRaw);
  const allPaths = new Set([...numMap.keys(), ...statusMap.keys()]);
  const files = Array.from(allPaths).map((p) => ({
    path: p,
    status: statusMap.get(p) || 'M',
    additions: numMap.get(p)?.additions ?? 0,
    deletions: numMap.get(p)?.deletions ?? 0,
  }));

  const level = classifyChangeDepth({ commitMessages, files });
  if (level === 'none') {
    console.log(`No bump needed (current version ${highest}).`);
    setOutput('bumped', 'false');
    setOutput('bump_level', 'none');
    setOutput('version', highest);
    setOutput('tag_name', `v${highest}`);
    return;
  }

  let nextVersion = bumpSemver(highest, level);
  const existingSet = new Set(semverTags);
  while (existingSet.has(`v${nextVersion}`)) {
    nextVersion = bumpSemver(nextVersion, 'patch');
  }

  console.log(
    `Depth=${level} (${files.length} files analyzed against ${latestTag || 'HEAD~1'}) -> ${highest} => ${nextVersion}`,
  );

  if (!dryRun) {
    syncVersionFiles(rootDir, nextVersion);
  }

  setOutput('bumped', 'true');
  setOutput('bump_level', level);
  setOutput('version', nextVersion);
  setOutput('tag_name', `v${nextVersion}`);
}

main();
