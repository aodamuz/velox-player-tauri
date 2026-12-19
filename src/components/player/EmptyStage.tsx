import gsap from 'gsap';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isAppActive, subscribeAppActivity } from '../../appActivity';
import veloxLogo from '../../assets/logo.webp';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { pure } from '../pure';
import { HERO_SEQUENCE } from './heroLogoMath';
import type { HeroLogoStage3D } from './HeroLogoStage3D';

export interface EmptyStageProps {
  onOpenFile: () => void;
}

function EmptyStageInner({ onOpenFile }: EmptyStageProps) {
  useLocale();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const logoWrapRef = useRef<HTMLDivElement | null>(null);
  const stage3DRef = useRef<HeroLogoStage3D | null>(null);
  const [fallbackActive, setFallbackActive] = useState<boolean>(false);

  // Lazy-mount the Three.js + GSAP 3D hero stage once.
  // The single master GSAP timeline inside HeroLogoStage3D drives waves
  // -> wave stabilization -> arc -> logo in exact lockstep with zero mouse parallax.
  useEffect(() => {
    const container = canvasMountRef.current;
    const stageEl = stageRef.current;
    if (!container || !stageEl) return;

    let cancelled = false;
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    stageEl.dataset.heroState = isAppActive() ? 'active' : 'paused';
    stageEl.dataset.heroPhase = reducedMotion ? 'idle' : 'delay';

    void import('./HeroLogoStage3D')
      .then(({ HeroLogoStage3D: StageClass }) => {
        if (cancelled || !canvasMountRef.current) return;
        try {
          stage3DRef.current = new StageClass({
            container: canvasMountRef.current,
            logoElement: logoWrapRef.current,
            reducedMotion,
            onContextLost: (lost) => {
              if (!cancelled) setFallbackActive(lost);
            },
            onStatusChange: ({ active, phase }) => {
              const el = stageRef.current;
              if (!el) return;
              el.dataset.heroState = active ? 'active' : 'paused';
              el.dataset.heroPhase = phase;
            },
          });
          setFallbackActive(false);
        } catch {
          if (!cancelled) setFallbackActive(true);
        }
      })
      .catch(() => {
        if (!cancelled) setFallbackActive(true);
      });

    return () => {
      cancelled = true;
      stage3DRef.current?.dispose();
      stage3DRef.current = null;
    };
  }, []);

  // CSS-only fallback entrance if WebGL fails or context is lost
  useEffect(() => {
    if (!fallbackActive) return;
    const logoEl = logoWrapRef.current;
    const stageEl = stageRef.current;
    if (!logoEl || !stageEl) return;

    const mm = gsap.matchMedia();
    let unsubActivity: (() => void) | null = null;

    mm.add(
      {
        reduceMotion: '(prefers-reduced-motion: reduce)',
        allowMotion: '(prefers-reduced-motion: no-preference)',
      },
      (context) => {
        const reduceMotion = Boolean(context.conditions?.reduceMotion);
        if (reduceMotion) {
          gsap.set(logoEl, { autoAlpha: 1, scale: 1, y: 0 });
          stageEl.dataset.heroPhase = 'idle';
          return;
        }

        const tl = gsap.timeline({ paused: true });
        tl.set(logoEl, { autoAlpha: 0, scale: 0.9, y: 20 }, 0);
        tl.to(
          logoEl,
          {
            autoAlpha: 1,
            scale: 1,
            y: 0,
            duration: HERO_SEQUENCE.logoDuration,
            ease: 'power3.out',
            onStart: () => {
              stageEl.dataset.heroPhase = 'logo';
            },
            onComplete: () => {
              stageEl.dataset.heroPhase = 'idle';
            },
          },
          HERO_SEQUENCE.delay,
        );

        const handleActivity = (active: boolean) => {
          stageEl.dataset.heroState = active ? 'active' : 'paused';
          if (active) {
            stageEl.dataset.heroPhase = 'delay';
            tl.restart(false);
          } else {
            tl.pause();
          }
        };

        handleActivity(isAppActive());
        unsubActivity = subscribeAppActivity(handleActivity);

        return () => {
          unsubActivity?.();
          unsubActivity = null;
          tl.kill();
        };
      },
    );

    return () => {
      unsubActivity?.();
      mm.revert();
    };
  }, [fallbackActive]);

  return (
    <div
      ref={stageRef}
      data-testid="hero-stage"
      data-hero-state="active"
      data-hero-phase="delay"
      className="relative size-full overflow-hidden bg-canvas flex items-center justify-center select-none"
    >
      {/* Subtle studio dual-tone CSS backdrop shown only when WebGL falls back */}
      {fallbackActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_48%_46%_at_38%_50%,rgba(255,106,0,0.16),transparent_68%),radial-gradient(ellipse_48%_46%_at_62%_50%,rgba(0,194,255,0.16),transparent_68%)]"
        />
      )}

      {/* Dedicated empty WebGL mount container (no backdrop-filter over canvas) */}
      <div
        ref={canvasMountRef}
        data-testid="hero-webgl-mount"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full"
      />

      {/* Centered Velox logo — starts hidden and animates strictly after waves and arc */}
      <div
        ref={logoWrapRef}
        data-testid="hero-logo"
        className="relative z-10 flex items-center justify-center p-4 opacity-0 invisible will-change-transform"
      >
        <button
          type="button"
          onClick={onOpenFile}
          aria-label={__('Open video or audio')}
          className="group relative flex items-center justify-center rounded-3xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 focus-visible:ring-offset-4 focus-visible:ring-offset-canvas"
        >
          <img
            src={veloxLogo}
            alt="Velox Player"
            width={420}
            height={420}
            decoding="async"
            {...({ fetchpriority: 'high' } as Record<string, string>)}
            draggable={false}
            className="relative w-[min(70vw,46vh,420px)] min-w-[200px] sm:w-[min(52vw,52vh,440px)] lg:w-[min(42vw,54vh,460px)] h-auto object-contain select-none drop-shadow-[0_18px_46px_rgba(0,0,0,0.65)]"
          />
        </button>
      </div>
    </div>
  );
}

export const EmptyStage = pure(EmptyStageInner);
