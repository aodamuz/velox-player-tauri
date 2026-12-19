export type TranslationValue = string | number | boolean | null | undefined;
export type TranslationReplacements = Record<string, TranslationValue>;
export type TranslationDictionary = Record<string, string>;

export interface LocaleOption {
  code: string;
  name: string;
}

export type LocaleLoader = () => Promise<TranslationDictionary>;

export const DEFAULT_LOCALE = 'en';

// Automatically discover every JSON translation file under src/lang/ at build time
// without hardcoding imports for specific languages.
const discoveredLoaders: Record<string, LocaleLoader> = {};
try {
  const modules = import.meta.glob<TranslationDictionary>('./lang/*.json', {
    import: 'default',
  });
  for (const [filePath, loader] of Object.entries(modules)) {
    const code = extractLocaleFromPath(filePath);
    if (code) {
      discoveredLoaders[code] = loader;
    }
  }
} catch {
  // Outside Vite (e.g. direct Bun/Node test runs), import.meta.glob is unavailable;
  // callers can use registerLocaleLoader / registerTranslations instead.
}

const dictionaryCache: Record<string, TranslationDictionary> = {
  [DEFAULT_LOCALE]: {},
};

const listeners = new Set<(locale: string) => void>();

let activeLocale: string = DEFAULT_LOCALE;
let activeDictionary: TranslationDictionary = dictionaryCache[DEFAULT_LOCALE];
let activeRequestId = 0;

function extractLocaleFromPath(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  return normalizeLocale(fileName.replace(/\.json$/i, ''));
}

function normalizeLocale(locale: string): string {
  return locale.trim().toLowerCase().replace(/_/g, '-');
}

function isTranslationDictionary(value: unknown): value is TranslationDictionary {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findMatchingLocale(locale: string): string | null {
  const normalized = normalizeLocale(locale);
  if (!normalized) return null;

  if (dictionaryCache[normalized] || discoveredLoaders[normalized]) {
    return normalized;
  }

  const base = normalized.split('-')[0];
  if (base && (dictionaryCache[base] || discoveredLoaders[base])) {
    return base;
  }

  return null;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener(activeLocale);
  }
}

function syncDocumentLang(locale: string): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = locale;
  }
}

/**
 * Returns the currently active locale code (e.g. "en" or "es").
 */
export function getLocale(): string {
  return activeLocale;
}

/**
 * Subscribes to active locale changes. Returns an unsubscribe function.
 */
export function subscribeLocale(listener: (locale: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Returns all available locale codes: built-in English first, followed by every
 * auto-discovered `src/lang/*.json` file and any runtime-registered dictionaries.
 */
export function getAvailableLocales(): string[] {
  const codes = new Set<string>([
    DEFAULT_LOCALE,
    ...Object.keys(discoveredLoaders),
    ...Object.keys(dictionaryCache),
  ]);
  return Array.from(codes).sort((a, b) => {
    if (a === DEFAULT_LOCALE) return -1;
    if (b === DEFAULT_LOCALE) return 1;
    return a.localeCompare(b);
  });
}

/**
 * Formats a locale code into its native human-readable language name using
 * `Intl.DisplayNames` (e.g. "en" -> "English", "es" -> "Español").
 */
export function getLocaleDisplayName(locale: string): string {
  const normalized = normalizeLocale(locale);
  if (!normalized) return DEFAULT_LOCALE.toUpperCase();

  try {
    const displayNames = new Intl.DisplayNames([normalized], { type: 'language' });
    const resolved = displayNames.of(normalized);
    if (resolved) {
      return resolved.charAt(0).toUpperCase() + resolved.slice(1);
    }
  } catch {
    // Fallback below if Intl.DisplayNames rejects a non-standard tag.
  }

  return normalized.toUpperCase();
}

/**
 * Returns available locales paired with their native display names for UI selectors.
 */
export function getLocaleOptions(): LocaleOption[] {
  return getAvailableLocales().map((code) => ({
    code,
    name: getLocaleDisplayName(code),
  }));
}

/**
 * Resolves the first preferred locale matching an available language pack
 * (exact match or base subtag such as "es-MX" -> "es"), defaulting to English.
 */
export function resolveSupportedLocale(preferred: readonly string[]): string {
  for (const candidate of preferred) {
    const matched = findMatchingLocale(candidate);
    if (matched) return matched;
  }
  return DEFAULT_LOCALE;
}

/**
 * Detects the best matching available locale from the browser/OS language settings.
 */
export function detectSystemLocale(): string {
  if (typeof navigator === 'undefined') return DEFAULT_LOCALE;
  const preferred: string[] = [];
  if (Array.isArray(navigator.languages)) {
    preferred.push(...navigator.languages);
  }
  if (typeof navigator.language === 'string' && navigator.language) {
    preferred.push(navigator.language);
  }
  return resolveSupportedLocale(preferred);
}

/**
 * Registers a translation dictionary for a given locale at runtime.
 */
export function registerTranslations(locale: string, translations: TranslationDictionary): void {
  const normalized = normalizeLocale(locale);
  if (!normalized) return;
  dictionaryCache[normalized] = translations;
  if (activeLocale === normalized) {
    activeDictionary = translations;
    notifyListeners();
  }
}

/**
 * Registers a lazy loader for a locale at runtime (useful for external packs or tests).
 */
export function registerLocaleLoader(locale: string, loader: LocaleLoader): void {
  const normalized = normalizeLocale(locale);
  if (!normalized) return;
  discoveredLoaders[normalized] = loader;
}

/**
 * Synchronously switches to a locale using an already-loaded dictionary.
 * If the locale has no loaded dictionary, falls back to displaying the original
 * English keys verbatim.
 */
export function setLocale(locale: string): string {
  activeRequestId += 1;
  const normalized = normalizeLocale(locale);
  const base = normalized.split('-')[0];
  const resolved = dictionaryCache[normalized]
    ? normalized
    : base && dictionaryCache[base]
      ? base
      : normalized || DEFAULT_LOCALE;

  activeLocale = resolved;
  activeDictionary = dictionaryCache[resolved] ?? {};
  syncDocumentLang(resolved);
  notifyListeners();

  return activeLocale;
}

/**
 * Asynchronously loads (if discovered and not yet cached) and activates a locale.
 * Falls back safely to the original English keys if the locale or file is missing
 * or fails to load.
 */
export async function loadLocale(locale: string): Promise<string> {
  const requestId = ++activeRequestId;
  const normalized = normalizeLocale(locale);
  const matched = findMatchingLocale(normalized);
  const target = matched ?? (normalized || DEFAULT_LOCALE);

  if (dictionaryCache[target]) {
    if (requestId === activeRequestId) {
      activeLocale = target;
      activeDictionary = dictionaryCache[target];
      syncDocumentLang(target);
      notifyListeners();
    }
    return target;
  }

  const loader = discoveredLoaders[target];
  if (!loader) {
    if (requestId === activeRequestId) {
      activeLocale = target;
      activeDictionary = {};
      syncDocumentLang(target);
      notifyListeners();
    }
    return target;
  }

  try {
    const loaded = await loader();
    const dict = isTranslationDictionary(loaded) ? loaded : {};
    dictionaryCache[target] = dict;
    if (requestId === activeRequestId) {
      activeLocale = target;
      activeDictionary = dict;
      syncDocumentLang(target);
      notifyListeners();
    }
    return target;
  } catch (err) {
    console.warn(`Failed to load translation file for locale '${target}'.`, err);
    if (requestId === activeRequestId) {
      activeLocale = DEFAULT_LOCALE;
      activeDictionary = dictionaryCache[DEFAULT_LOCALE] ?? {};
      syncDocumentLang(DEFAULT_LOCALE);
      notifyListeners();
    }
    return DEFAULT_LOCALE;
  }
}

/**
 * Laravel-style translation helper.
 *
 * Looks up `key` in the active language JSON dictionary (auto-discovered from
 * `src/lang/*.json`). If the active language or the specific `key` does not
 * exist, falls back to returning the original `key` string verbatim.
 *
 * Supports `:placeholder` interpolation with three casing variants (first
 * occurrence only, matching native `String.prototype.replace` semantics):
 *   - `:name` -> `value`
 *   - `:Name` -> `value` with its first letter uppercased
 *   - `:NAME` -> `value` uppercased
 *
 * Example:
 *   `__('There are :amount songs in the history.', { amount: 44 })`
 */
export function __(key: string, replace?: TranslationReplacements): string {
  const found = activeDictionary[key];
  let translation: string = found ? found : key;

  if (!replace) return translation;

  const keys = Object.keys(replace);
  const hasPlaceholders = translation.includes(':');

  for (let i = 0; i < keys.length; i++) {
    const placeholderKey = keys[i];
    const value = replace[placeholderKey];

    if (value === null || value === undefined) {
      console.warn(
        `Translation '${translation}' for key '${placeholderKey}' contains a null or undefined replacement.`,
      );
      continue;
    }

    if (!hasPlaceholders) continue;

    const strValue = String(value);

    // Capitalized variant, e.g. ":Name" -> "Alice"
    translation = translation.replace(
      ':' + placeholderKey.charAt(0).toUpperCase() + placeholderKey.slice(1),
      strValue.charAt(0).toUpperCase() + strValue.slice(1),
    );

    // Fully uppercased variant, e.g. ":NAME" -> "ALICE"
    translation = translation.replace(':' + placeholderKey.toUpperCase(), strValue.toUpperCase());

    // Plain variant, e.g. ":name" -> "alice"
    translation = translation.replace(':' + placeholderKey, strValue);
  }

  return translation;
}

export default __;
