import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_REPO = 'aodamuz/velox';

export function normalizeVersion(tagOrVersion) {
  const cleaned = String(tagOrVersion ?? '').trim().replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(cleaned)) {
    throw new Error(`Invalid SemVer version: "${tagOrVersion}"`);
  }
  return cleaned;
}

export function buildDownloadUrl({ repo, tag, filename }) {
  const cleanRepo = String(repo || DEFAULT_REPO).trim().replace(/^\/+|\/+$/g, '');
  const cleanTag = String(tag || '').trim();
  const cleanFile = String(filename || '').trim();
  if (!cleanRepo || !cleanRepo.includes('/')) {
    throw new Error(`Invalid repository slug: "${repo}"`);
  }
  if (!cleanTag) {
    throw new Error('Missing release tag');
  }
  if (!cleanFile) {
    throw new Error('Missing asset filename');
  }
  const releaseFilename = cleanFile.replaceAll(' ', '.');
  return `https://github.com/${cleanRepo}/releases/download/${encodeURIComponent(cleanTag)}/${encodeURIComponent(releaseFilename)}`;
}

export function createLatestJsonManifest({
  repo = DEFAULT_REPO,
  tag,
  version,
  exeFilename,
  signature,
  notes = '',
  pubDate = new Date().toISOString(),
}) {
  const cleanSignature = String(signature ?? '').trim();
  if (!cleanSignature) {
    throw new Error('Updater signature content is empty');
  }
  const normalizedVersion = normalizeVersion(version || tag);
  const url = buildDownloadUrl({ repo, tag: tag || `v${normalizedVersion}`, filename: exeFilename });

  return {
    version: normalizedVersion,
    notes: String(notes || `Velox Player v${normalizedVersion}`).trim(),
    pub_date: new Date(pubDate).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    platforms: {
      'windows-x86_64': {
        signature: cleanSignature,
        url,
      },
    },
  };
}

function getArg(args, flag) {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : '';
}

function main() {
  const args = process.argv.slice(2);
  const assetsDir = path.resolve(getArg(args, '--assets-dir') || 'release-assets');
  const tag = getArg(args, '--tag') || process.env.RELEASE_TAG || '';
  const repo = getArg(args, '--repo') || process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
  const outputPath = path.resolve(getArg(args, '--output') || path.join(assetsDir, 'latest.json'));
  const notes = getArg(args, '--notes') || process.env.RELEASE_NOTES || '';

  if (!fs.existsSync(assetsDir)) {
    throw new Error(`Assets directory does not exist: ${assetsDir}`);
  }

  const files = fs.readdirSync(assetsDir);
  const sigFile = files.find((name) => name.toLowerCase().endsWith('.exe.sig'));
  if (!sigFile) {
    throw new Error(`No NSIS .exe.sig file found in ${assetsDir}`);
  }
  const exeFilename = sigFile.slice(0, -4);
  if (!files.includes(exeFilename)) {
    throw new Error(`Matching installer "${exeFilename}" not found alongside "${sigFile}"`);
  }

  const signature = fs.readFileSync(path.join(assetsDir, sigFile), 'utf8');
  const manifest = createLatestJsonManifest({
    repo,
    tag,
    version: tag,
    exeFilename,
    signature,
    notes,
  });

  fs.writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Generated ${outputPath} for ${manifest.version} (${exeFilename}).`);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
