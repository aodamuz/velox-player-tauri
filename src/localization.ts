/**
 * Resolves a translation string for the given key and interpolates any
 * `:placeholder` tokens found in it with values from the `replace` map.
 *
 * Lookup:
 * - `key` is looked up in `window.config.translations`. If no truthy
 *   translation exists for it (missing entry or empty string), the raw
 *   `key` itself is returned as a fallback.
 *
 * Placeholder interpolation:
 * - For every entry `{ someKey: someValue }` in `replace`, up to three
 *   placeholder variants are searched for in the translation and replaced
 *   (first occurrence only, matching native `String.prototype.replace`
 *   semantics with a string argument — repeated occurrences of the same
 *   placeholder are NOT all replaced):
 *     - `:someKey`  -> `someValue`
 *     - `:SOMEKEY`  -> `someValue` uppercased
 *     - `:SomeKey`  -> `someValue` with only its first letter uppercased
 * - An entry whose value is `null` is skipped and logged via
 *   `console.error` instead of being interpolated as the literal
 *   string `"null"`. This validation runs for every `replace` entry
 *   regardless of whether the translation actually contains a matching
 *   placeholder, preserving the original validation behavior.
 *
 * Performance characteristics (vs. a naive implementation):
 * - Returns immediately when `replace` is omitted, without allocating
 *   an empty object/array (avoids the old `Object.entries(replace || {})`
 *   pattern).
 * - Iterates `replace` with a plain indexed loop over `Object.keys()`
 *   instead of `Object.entries().forEach()`, avoiding the allocation of
 *   intermediate `[key, value]` pair arrays and per-item callback
 *   invocation overhead.
 * - Builds each placeholder/replacement pair with local variables
 *   instead of `searches`/`replacements` arrays, avoiding two array
 *   allocations per replaced key.
 * - Performs a single cheap `includes(':')` check on the translation up
 *   front; if the translation contains no `:` at all, none of the
 *   (potentially costly, for long translations) `.replace()` calls are
 *   attempted, since no placeholder could possibly match.
 * - Caches `window.config.translations[key]` in a local variable
 *   instead of reading the property twice.
 *
 * @param key - The translation key to resolve. Used as-is (verbatim)
 *              if no translation is registered for it.
 * @param replace - Optional map of placeholder names to their
 *                   replacement values, e.g. `{ name: 'Alice' }` to
 *                   fill in a `:name` placeholder.
 * @returns The resolved translation string with all applicable
 *          placeholders interpolated.
 */
export default (key: string, replace?: Record<string, string>): string => {
  const found = window.config.translations[key]
  let translation: string = found ? found : key

  if (!replace) return translation

  const keys = Object.keys(replace)
  const hasPlaceholders = translation.includes(':')

  for (let i = 0; i < keys.length; i++) {
    const placeholderKey = keys[i]
    const value = replace[placeholderKey]

    if (value === null) {
      console.warn(
        `Translation '${translation}' for key '${placeholderKey}' contains a null replacement.`
      )

      continue
    }

    if (!hasPlaceholders) continue

    const strValue = String(value)

    // Capitalized variant, e.g. ":Name" -> "Alice"
    translation = translation.replace(
      ':' + placeholderKey.charAt(0).toUpperCase() + placeholderKey.slice(1),
      strValue.charAt(0).toUpperCase() + strValue.slice(1)
    )

    // Fully uppercased variant, e.g. ":NAME" -> "ALICE"
    translation = translation.replace(':' + placeholderKey.toUpperCase(), strValue.toUpperCase())

    // Plain variant, e.g. ":name" -> "Alice"
    translation = translation.replace(':' + placeholderKey, strValue)
  }

  return translation
}
