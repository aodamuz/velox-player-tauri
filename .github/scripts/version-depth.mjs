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

const LEVEL_RANK = {
  none: 0,
  patch: 1,
  minor: 2,
  major: 3,
};

const CODE_PATH_RE = /^(src\/|src-tauri\/src\/|src-tauri\/capabilities\/|\.github\/scripts\/)/;
const DEPENDENCY_MANIFEST_RE = /^(package\.json|src-tauri\/Cargo\.toml|src-tauri\/tauri\.conf\.json)$/;
const DOCS_OR_META_RE =
  /^(README\.md|LICENSE|\.gitignore|src-tauri\/\.gitignore|\.github\/workflows\/|docs\/|metadata\.json|skills-lock\.json|\.agents\/)/i;

const VERSION_ONLY_FILES = new Set([
  'package.json',
  'src-tauri/Cargo.toml',
  'src-tauri/tauri.conf.json',
]);

// Conventional Commits header regex: <type>[optional scope][!]: <description>
const CONVENTIONAL_HEADER_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+/i;

const BREAKING_SIGNAL_RE =
  /\bBREAKING[- ]CHANGE\b|\[major\]/i;
const MINOR_TAG_RE = /\[minor\]/i;
const PATCH_TAG_RE = /\[patch\]/i;
const SKIP_TAG_RE = /\[(skip version|no release|skip release)\]/i;

const NATURAL_FEATURE_RE =
  /\b(feature|implement(?:s|ed|ing)?|introduce(?:s|d|ing)?|new\s+(?:mode|page|view|panel|player|screen|feature|system|engine|module|component|tool|option|setting|support)|agreg(?:a|ar|o|ó|ado|ada)|añad(?:e|ir|o|ió|ido|ida)|incorpor(?:a|ar|o|ó)|nueva\s+(?:funci[oó]n|caracter[ií]stica|vista|pantalla|secci[oó]n|opci[oó]n)|soporte\s+para)\b/i;

const NATURAL_PATCH_RE =
  /\b(fix(?:es|ed|ing)?|bug|bugfix|hotfix|patch|repair|resolve(?:s|d)?|prevent(?:s|ed)?|correct(?:s|ed)?|error|crash|revert|perf|performance|refactor|optimi[sz]e(?:s|d)?|adjust|tune|tweak|clean(?:up)?|style|css|ui\s+tweak|arregl(?:a|ar|o|ó)|correg(?:ir|ido)|correcci[oó]n|solucion(?:a|ar|o|ó)|fallo|ajust(?:a|ar|e|ó)|optimiz(?:a|ar|o|ó)|mejor(?:a|ar|o|ó)|limpi(?:a|ar|eza))\b/i;

function maxLevel(a, b) {
  return LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a;
}

function classifySingleCommit(message) {
  const trimmed = String(message || '').trim();
  if (!trimmed) {
    return { level: null, reason: '' };
  }

  if (/^chore\(release\):/i.test(trimmed) || SKIP_TAG_RE.test(trimmed)) {
    return { level: 'none', reason: 'Release or skip-version commit' };
  }

  if (BREAKING_SIGNAL_RE.test(trimmed)) {
    return { level: 'major', reason: 'Explicit BREAKING CHANGE or [major] marker' };
  }

  const convMatch = trimmed.match(CONVENTIONAL_HEADER_RE);
  if (convMatch) {
    const type = convMatch[1].toLowerCase();
    const isBreaking = Boolean(convMatch[3]);
    if (isBreaking) {
      return { level: 'major', reason: `Breaking change marker (${type}!:)` };
    }
    if (type === 'feat') {
      return { level: 'minor', reason: 'Conventional commit feat:' };
    }
    if (
      type === 'fix' ||
      type === 'perf' ||
      type === 'refactor' ||
      type === 'revert' ||
      type === 'style' ||
      type === 'build' ||
      type === 'deps'
    ) {
      return { level: 'patch', reason: `Conventional commit ${type}:` };
    }
    if (type === 'docs' || type === 'test' || type === 'chore' || type === 'ci') {
      if (MINOR_TAG_RE.test(trimmed)) {
        return { level: 'minor', reason: 'Explicit [minor] marker' };
      }
      if (PATCH_TAG_RE.test(trimmed)) {
        return { level: 'patch', reason: 'Explicit [patch] marker' };
      }
      return { level: 'none', reason: `Non-functional conventional commit (${type}:)` };
    }
  }

  if (MINOR_TAG_RE.test(trimmed)) {
    return { level: 'minor', reason: 'Explicit [minor] marker' };
  }
  if (PATCH_TAG_RE.test(trimmed)) {
    return { level: 'patch', reason: 'Explicit [patch] marker' };
  }

  // Unprefixed natural-language messages (English & Spanish)
  if (NATURAL_FEATURE_RE.test(trimmed) && !/\b(fix|bug|error|crash|arregl|correg)\b/i.test(trimmed)) {
    return { level: 'minor', reason: 'Feature description detected in commit message' };
  }
  if (NATURAL_PATCH_RE.test(trimmed)) {
    return { level: 'patch', reason: 'Fix/maintenance description detected in commit message' };
  }

  return { level: null, reason: '' };
}

/**
 * Classifies change depth according to SemVer 2.0.0 + Conventional Commits,
 * returning both the bump level and a human-readable reason.
 *
 * - 'major': ONLY on explicit breaking change signals (BREAKING CHANGE, !:, [major]).
 *            Never auto-bumped from line/file counts.
 * - 'minor': Explicit feat:/[minor], feature description, or substantial multi-file
 *            new functionality when commit messages are ambiguous.
 * - 'patch': Bugfixes, small edits, refactors, perf, style, or dependency updates.
 * - 'none':  Release-only, docs-only, CI/workflow-only, or test-only changes.
 */
export function classifyChangeDepthDetails({ commitMessages = [], files = [] }) {
  const nonEmptyCommits = commitMessages
    .map((m) => String(m || '').trim())
    .filter(Boolean);

  if (files.length === 0) {
    return { level: 'none', reason: 'No changed files detected' };
  }

  if (
    nonEmptyCommits.length > 0 &&
    nonEmptyCommits.every((m) => /^chore\(release\):/i.test(m)) &&
    files.every((f) => VERSION_ONLY_FILES.has(String(f.path || '').replace(/\\/g, '/')))
  ) {
    return { level: 'none', reason: 'Release version-bump commit only' };
  }

  let codeFilesCount = 0;
  let newCodeFilesCount = 0;
  let codeLinesChanged = 0;
  let dependencyManifestChanged = false;
  let onlyDocsOrMeta = true;

  for (const f of files) {
    const p = String(f.path || '').replace(/\\/g, '/');
    const additions = Number.isFinite(f.additions) ? f.additions : 0;
    const deletions = Number.isFinite(f.deletions) ? f.deletions : 0;
    const delta = additions + deletions;

    if (!DOCS_OR_META_RE.test(p)) {
      onlyDocsOrMeta = false;
    }

    if (CODE_PATH_RE.test(p)) {
      codeFilesCount++;
      codeLinesChanged += delta;
      if (String(f.status || '').toUpperCase().startsWith('A')) {
        newCodeFilesCount++;
      }
    } else if (DEPENDENCY_MANIFEST_RE.test(p)) {
      dependencyManifestChanged = true;
    }
  }

  // Evaluate each commit individually and take the highest explicit signal.
  let highestExplicit = 'none';
  let highestReason = '';
  let hasExplicitSignal = false;
  let hasAmbiguousCommit = false;

  for (const msg of nonEmptyCommits) {
    const result = classifySingleCommit(msg);
    if (result.level === null) {
      hasAmbiguousCommit = true;
      continue;
    }
    hasExplicitSignal = true;
    if (LEVEL_RANK[result.level] > LEVEL_RANK[highestExplicit]) {
      highestExplicit = result.level;
      highestReason = result.reason;
    }
  }

  // Explicit major / minor always wins immediately.
  if (highestExplicit === 'major' || highestExplicit === 'minor') {
    return { level: highestExplicit, reason: highestReason };
  }

  // If changes are strictly docs / CI / workflow / gitignore / metadata, never bump.
  if (onlyDocsOrMeta) {
    return { level: 'none', reason: 'Docs, workflow, or metadata changes only' };
  }

  // If explicit patch signal was found and no ambiguous commit needs structural fallback, return patch.
  if (highestExplicit === 'patch' && !hasAmbiguousCommit) {
    return { level: 'patch', reason: highestReason };
  }

  // Fallback to diff depth ONLY for ambiguous/unprefixed commits or mixed commits without feat/breaking.
  if (hasAmbiguousCommit || !hasExplicitSignal) {
    if (
      (newCodeFilesCount >= 2 && codeLinesChanged >= 250) ||
      (codeFilesCount >= 6 && codeLinesChanged >= 400)
    ) {
      return {
        level: 'minor',
        reason: `Substantial multi-file code change (${codeFilesCount} files, ${newCodeFilesCount} new, ${codeLinesChanged} lines)`,
      };
    }

    if (codeFilesCount > 0 || dependencyManifestChanged) {
      return {
        level: maxLevel(highestExplicit, 'patch'),
        reason:
          highestExplicit === 'patch'
            ? highestReason
            : `Targeted code or manifest change (${codeFilesCount} code files, ${codeLinesChanged} lines)`,
      };
    }
  }

  if (highestExplicit === 'patch') {
    return { level: 'patch', reason: highestReason };
  }

  // Explicit non-functional commits (chore:/ci:/docs:/test:) even if touching non-doc files
  // only bump patch if actual application code was modified.
  if (hasExplicitSignal && !hasAmbiguousCommit) {
    return {
      level: 'none',
      reason: highestReason || 'Non-functional commits only',
    };
  }

  return { level: 'none', reason: 'No app-impacting changes detected' };
}

export function classifyChangeDepth(input) {
  return classifyChangeDepthDetails(input).level;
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
