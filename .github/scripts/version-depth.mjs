import fs from 'node:fs';
import path from 'node:path';

export function parseSemver(version) {
  const m = String(version ?? '')
    .trim()
    .replace(/^v/i, '')
    .match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) {
    throw new Error(`Invalid semantic version: "${version}"`);
  }
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
  };
}

export function formatSemver({ major, minor, patch }) {
  return `${major}.${minor}.${patch}`;
}

export function compareSemver(a, b) {
  const pa = typeof a === 'string' ? parseSemver(a) : a;
  const pb = typeof b === 'string' ? parseSemver(b) : b;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

export function bumpSemver(version, level) {
  const v = parseSemver(version);
  switch (level) {
    case 'major':
      return formatSemver({ major: v.major + 1, minor: 0, patch: 0 });
    case 'minor':
      return formatSemver({ major: v.major, minor: v.minor + 1, patch: 0 });
    case 'patch':
      return formatSemver({ major: v.major, minor: v.minor, patch: v.patch + 1 });
    case 'none':
      return formatSemver(v);
    default:
      throw new Error(`Unsupported bump level: "${level}"`);
  }
}

const CODE_PATH_RE = /^(src\/|src-tauri\/src\/|src-tauri\/capabilities\/|\.github\/scripts\/)/;
const MANIFEST_PATH_RE = /^(package\.json|src-tauri\/Cargo\.toml|src-tauri\/tauri\.conf\.json)$/;
const VERSION_ONLY_FILES = new Set([
  'package.json',
  'src-tauri/Cargo.toml',
  'src-tauri/tauri.conf.json',
]);

/**
 * Classifies change depth into 'none' | 'patch' | 'minor' | 'major'
 * using commit messages, changed file count/statuses, and diff line magnitude.
 */
export function classifyChangeDepth({ commitMessages = [], files = [] }) {
  const nonEmptyCommits = commitMessages
    .map((m) => String(m || '').trim())
    .filter(Boolean);

  if (
    files.length === 0 ||
    (nonEmptyCommits.length > 0 &&
      nonEmptyCommits.every((m) => /^chore\(release\):/i.test(m)) &&
      files.every((f) => VERSION_ONLY_FILES.has(f.path)))
  ) {
    return 'none';
  }

  const joinedCommits = nonEmptyCommits.join('\n');

  // Explicit major / breaking change signals
  if (
    /\bBREAKING CHANGE\b/i.test(joinedCommits) ||
    /^[a-z]+(\([^)]+\))?!:/m.test(joinedCommits) ||
    /\[major\]/i.test(joinedCommits)
  ) {
    return 'major';
  }

  let codeFilesCount = 0;
  let newCodeFilesCount = 0;
  let codeLinesChanged = 0;
  let manifestOrWorkflowChanged = false;

  for (const f of files) {
    const p = String(f.path || '').replace(/\\/g, '/');
    const additions = Number.isFinite(f.additions) ? f.additions : 0;
    const deletions = Number.isFinite(f.deletions) ? f.deletions : 0;
    const delta = additions + deletions;

    if (CODE_PATH_RE.test(p)) {
      codeFilesCount++;
      codeLinesChanged += delta;
      if (String(f.status || '').toUpperCase().startsWith('A')) {
        newCodeFilesCount++;
      }
    } else if (MANIFEST_PATH_RE.test(p) || p.startsWith('.github/workflows/')) {
      manifestOrWorkflowChanged = true;
      codeLinesChanged += delta;
    }
  }

  // Deep architectural overhaul across many files & lines -> major
  if (codeFilesCount >= 12 && codeLinesChanged >= 700) {
    return 'major';
  }

  // Explicit feature / minor cue or substantial multi-file / new-module / dependency depth -> minor
  if (
    /^feat(\([^)]+\))?:/m.test(joinedCommits) ||
    /\[minor\]/i.test(joinedCommits) ||
    newCodeFilesCount >= 1 ||
    codeFilesCount >= 4 ||
    codeLinesChanged >= 120 ||
    manifestOrWorkflowChanged
  ) {
    return 'minor';
  }

  return 'patch';
}

export function readCurrentVersions(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  const tauriConfPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
  const cargoPath = path.join(rootDir, 'src-tauri', 'Cargo.toml');

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
  const cargoRaw = fs.readFileSync(cargoPath, 'utf8');
  const cargoMatch = cargoRaw.match(/^version\s*=\s*"([^"]+)"/m);

  return {
    packageJson: String(pkg.version || '0.0.0'),
    tauriConf: String(tauriConf.version || '0.0.0'),
    cargoToml: cargoMatch ? cargoMatch[1] : '0.0.0',
  };
}

export function syncVersionFiles(rootDir, nextVersion) {
  parseSemver(nextVersion);

  const pkgPath = path.join(rootDir, 'package.json');
  const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
  const pkgUpdated = pkgRaw.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${nextVersion}$3`,
  );
  fs.writeFileSync(pkgPath, pkgUpdated, 'utf8');

  const tauriConfPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
  const tauriRaw = fs.readFileSync(tauriConfPath, 'utf8');
  const tauriUpdated = tauriRaw.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${nextVersion}$3`,
  );
  fs.writeFileSync(tauriConfPath, tauriUpdated, 'utf8');

  const cargoPath = path.join(rootDir, 'src-tauri', 'Cargo.toml');
  const cargoRaw = fs.readFileSync(cargoPath, 'utf8');
  const cargoUpdated = cargoRaw.replace(
    /(\[package\][\s\S]*?^version\s*=\s*")([^"]+)(")/m,
    `$1${nextVersion}$3`,
  );
  fs.writeFileSync(cargoPath, cargoUpdated, 'utf8');
}
