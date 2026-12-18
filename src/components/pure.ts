import { Component, type ComponentChildren, type ComponentType, h } from 'preact';

export function shallowEqualProps(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
): boolean {
  if (Object.is(prev, next)) return true;
  const keysPrev = Object.keys(prev);
  const keysNext = Object.keys(next);
  if (keysPrev.length !== keysNext.length) return false;
  for (let i = 0; i < keysPrev.length; i++) {
    const key = keysPrev[i];
    if (!Object.prototype.hasOwnProperty.call(next, key) || !Object.is(prev[key], next[key])) {
      return false;
    }
  }
  return true;
}

/**
 * Lightweight Preact core memoization wrapper using shouldComponentUpdate + Object.is.
 * Avoids pulling in preact/compat while preserving pure core bundle size.
 */
export function pure<P extends object>(
  Wrapped: ComponentType<P>,
  areEqual: (prev: P, next: P) => boolean = (prev, next) =>
    shallowEqualProps(prev as Record<string, unknown>, next as Record<string, unknown>),
): ComponentType<P> {
  class PureWrapper extends Component<P> {
    override shouldComponentUpdate(nextProps: Readonly<P>): boolean {
      return !areEqual(this.props, nextProps);
    }

    override render(): ComponentChildren {
      return h(Wrapped, this.props);
    }
  }
  return PureWrapper as unknown as ComponentType<P>;
}
