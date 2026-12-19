import { signal } from '@preact/signals';
import { getLocale, subscribeLocale } from '../localization';

const localeSignal = signal<string>(getLocale());
let subscribed = false;

function ensureLocaleSubscription(): void {
  if (subscribed) return;
  subscribed = true;
  subscribeLocale((next) => {
    localeSignal.value = next;
  });
}

/**
 * Subscribes a Preact component to runtime locale changes via a single shared
 * signal so `pure()` components re-render immediately when the user switches
 * the application language without registering per-component effects.
 */
export function useLocale(): string {
  ensureLocaleSubscription();
  return localeSignal.value;
}
