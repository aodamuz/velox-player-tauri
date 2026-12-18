import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import {
  bumpSemver,
  classifyChangeDepthDetails,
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
    fs.appendFileSync(outFile, `${name}=${String(value).replace(/\r?\n/g, ' ')}\n`, 'utf8');
  }
}

function appendSummary(markdown) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    fs.appendFileSync(summaryFile, `${markdown}\n`, 'utf8');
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
  const args = process.argv.slice(2);
  const rootDir = process.cwd();

  const setVersionIdx = args.indexOf('--set-version');
  if (setVersionIdx !== -1) {
    const targetVersion = args[setVersionIdx + 1];
    if (!targetVersion) {
      throw new Error('Missing version argument for --set-version');
    }
    const clean = formatSemver(parseSemver(targetVersion));
    syncVersionFiles(rootDir, clean);
    console.log(`Synced version files to ${clean} (local workspace only, no commit).`);
    return;
  }

  const dryRun = args.includes('--dry-run');
  const noWrite = dryRun || args.includes('--no-write');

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
    const reason = `HEAD already tagged with ${existingTag}`;
    console.log(`${reason}; skipping bump.`);
    setOutput('bumped', 'false');
    setOutput('bump_level', 'none');
    setOutput('version', existingVer);
    setOutput('tag_name', existingTag);
    setOutput('reason', reason);
    return;
  }

  // First release when no SemVer tags exist yet: publish the manifest version (e.g. v1.0.0) cleanly.
  if (!latestTag) {
    const initialTag = `v${highest}`;
    const reason = `Initial release (no existing SemVer tags found); starting at ${initialTag}`;
    console.log(reason);
    setOutput('bumped', 'true');
    setOutput('bump_level', 'initial');
    setOutput('version', highest);
    setOutput('tag_name', initialTag);
    setOutput('reason', reason);
    appendSummary(
      `### Version Check\n- **Decision**: \`initial\` (\`${initialTag}\`)\n- **Reason**: ${reason}`,
    );
    return;
  }

  const range = `${latestTag}..HEAD`;
  const effectiveRange = range;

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

  const { level, reason } = classifyChangeDepthDetails({ commitMessages, files });
  if (level === 'none') {
    console.log(`No bump needed (current version ${highest}). Reason: ${reason}`);
    setOutput('bumped', 'false');
    setOutput('bump_level', 'none');
    setOutput('version', highest);
    setOutput('tag_name', `v${highest}`);
    setOutput('reason', reason);
    appendSummary(
      `### Version Check\n- **Decision**: \`none\` (stays \`v${highest}\`)\n- **Reason**: ${reason}\n- **Files analyzed**: ${files.length} (since \`${latestTag || 'HEAD~1'}\`)`,
    );
    return;
  }

  let nextVersion = bumpSemver(highest, level);
  const existingSet = new Set(semverTags);
  while (existingSet.has(`v${nextVersion}`)) {
    nextVersion = bumpSemver(nextVersion, 'patch');
  }

  console.log(
    `Depth=${level} (${files.length} files analyzed against ${latestTag || 'HEAD~1'}) -> ${highest} => ${nextVersion} (${reason})`,
  );

  if (!noWrite) {
    syncVersionFiles(rootDir, nextVersion);
  }

  setOutput('bumped', 'true');
  setOutput('bump_level', level);
  setOutput('version', nextVersion);
  setOutput('tag_name', `v${nextVersion}`);
  setOutput('reason', reason);
  appendSummary(
    `### Version Check\n- **Decision**: \`${level}\` (\`v${highest}\` -> \`v${nextVersion}\`)\n- **Reason**: ${reason}\n- **Files analyzed**: ${files.length} (since \`${latestTag || 'HEAD~1'}\`)`,
  );
}

main();
