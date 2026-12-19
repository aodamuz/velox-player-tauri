import test from 'node:test';
import assert from 'node:assert/strict';
import esTranslations from './lang/es.json';
import {
  __,
  getAvailableLocales,
  getLocale,
  getLocaleDisplayName,
  getLocaleOptions,
  loadLocale,
  registerLocaleLoader,
  registerTranslations,
  resolveSupportedLocale,
  setLocale,
  subscribeLocale,
} from './localization';

// Outside Vite, import.meta.glob is unavailable; register a lazy loader for es.json in tests.
registerLocaleLoader('es', async () => esTranslations);

test('defaults to English and falls back to the original key', () => {
  setLocale('en');
  assert.equal(getLocale(), 'en');
  assert.equal(__('History'), 'History');
  assert.equal(
    __('There are :amount songs in the history.', { amount: 44 }),
    'There are 44 songs in the history.',
  );
});

test('lazy-loads discovered locale files via loadLocale and supports base-subtag fallback', async () => {
  try {
    const resolved = await loadLocale('es');
    assert.equal(resolved, 'es');
    assert.equal(getLocale(), 'es');
    assert.equal(__('History'), 'Historial');
    assert.equal(__('Volume :pct%', { pct: 75 }), 'Volumen 75%');
    assert.equal(
      __(':count files in playlist (:current/:total)', { count: 4, current: 2, total: 4 }),
      '4 archivos en la lista (2/4)',
    );

    // Base subtag fallback: es-MX -> es
    const regional = await loadLocale('es-MX');
    assert.equal(regional, 'es');
    assert.equal(__('History'), 'Historial');

    // Sync setLocale also hits the cached dictionary after loadLocale
    setLocale('en');
    assert.equal(__('History'), 'History');
    setLocale('es-AR');
    assert.equal(__('History'), 'Historial');
  } finally {
    setLocale('en');
  }
});

test('falls back to original English text when key or language does not exist', async () => {
  try {
    await loadLocale('es');
    assert.equal(
      __('There are :amount songs in the history.', { amount: 44 }),
      'There are 44 songs in the history.',
    );

    await loadLocale('fr');
    assert.equal(getLocale(), 'fr');
    assert.equal(__('History'), 'History');
    assert.equal(__('Play (Space)'), 'Play (Space)');
    assert.equal(__('Speed :speed', { speed: '1.5x' }), 'Speed 1.5x');
  } finally {
    setLocale('en');
  }
});

test('falls back safely to English when a locale loader fails', async () => {
  const prevWarn = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    registerLocaleLoader('broken-loc', async () => {
      throw new Error('network failure');
    });
    const resolved = await loadLocale('broken-loc');
    assert.equal(resolved, 'en');
    assert.equal(getLocale(), 'en');
    assert.equal(__('History'), 'History');
    assert.equal(warnings.length, 1);
  } finally {
    console.warn = prevWarn;
    setLocale('en');
  }
});

test('resolves supported locales, display names, options, and subscriptions', () => {
  const events: string[] = [];
  const unsubscribe = subscribeLocale((next) => events.push(next));
  try {
    assert.equal(resolveSupportedLocale(['fr-FR', 'es-MX', 'en-US']), 'es');
    assert.equal(resolveSupportedLocale(['de-DE', 'ja-JP']), 'en');

    assert.equal(getLocaleDisplayName('en'), 'English');
    assert.equal(getLocaleDisplayName('es'), 'Español');

    const options = getLocaleOptions();
    assert.equal(options[0]?.code, 'en');
    assert.equal(options.some((opt) => opt.code === 'es' && opt.name === 'Español'), true);

    setLocale('es');
    setLocale('en');
    assert.deepEqual(events, ['es', 'en']);

    unsubscribe();
    setLocale('es');
    assert.deepEqual(events, ['es', 'en']);
  } finally {
    unsubscribe();
    setLocale('en');
  }
});

test('supports :key, :Key, and :KEY casing and skips null/undefined replacements', () => {
  try {
    registerTranslations('test-loc', {
      'Hello :name, :Name, :NAME!': 'Hola :name, :Name, :NAME!',
      'Count is :count': 'Total: :count',
    });
    setLocale('test-loc');

    assert.equal(
      __('Hello :name, :Name, :NAME!', { name: 'velox' }),
      'Hola velox, Velox, VELOX!',
    );

    const prevWarn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      assert.equal(__('Count is :count', { count: null }), 'Total: :count');
      assert.equal(__('Count is :count', { count: undefined }), 'Total: :count');
      assert.equal(warnings.length, 2);
    } finally {
      console.warn = prevWarn;
    }

    assert.equal(getAvailableLocales().includes('es'), true);
    assert.equal(getAvailableLocales().includes('en'), true);
  } finally {
    setLocale('en');
  }
});
