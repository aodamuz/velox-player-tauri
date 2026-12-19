import gsap from 'gsap';
import { useEffect, useRef, useState } from 'preact/hooks';
import veloxLogo from '../../assets/logo.webp';
import { pure } from '../pure';
import type { HeroLogoStage3D } from './HeroLogoStage3D';

export interface EmptyStageProps {
  onOpenFile: () => void;
}

function EmptyStageInner({ onOpenFile }: EmptyStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const logoWrapRef = useRef<HTMLDivElement | null>(null);
  const stage3DRef = useRef<HeroLogoStage3D | null>(null);
  const [fallbackActive, setFallbackActive] = useState<boolean>(false);

  // Lazy-mount the Three.js + GSAP 3D hero stage once so initial paint is instant
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    let cancelled = false;
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    void import('./HeroLogoStage3D')
      .then(({ HeroLogoStage3D: StageClass }) => {
        if (cancelled || !canvasMountRef.current) return;
        try {
          stage3DRef.current = new StageClass({
            container: canvasMountRef.current,
            reducedMotion,
            onContextLost: (lost) => {
              if (!cancelled) setFallbackActive(lost);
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

  // GSAP logo entrance, subtle breathing float, and responsive pointer parallax
  useEffect(() => {
    const logoEl = logoWrapRef.current;
    const stageEl = stageRef.current;
    if (!logoEl || !stageEl) return;

    const mm = gsap.matchMedia();

    mm.add(
      {
        reduceMotion: '(prefers-reduced-motion: reduce)',
        allowMotion: '(prefers-reduced-motion: no-preference)',
      },
      (context) => {
        const reduceMotion = Boolean(context.conditions?.reduceMotion);
        if (reduceMotion) {
          gsap.set(logoEl, { opacity: 1, scale: 1, x: 0, y: 0, rotation: 0 });
          return;
        }

        const tl = gsap.timeline();
        tl.fromTo(
          logoEl,
          { opacity: 0, scale: 0.86, y: 18 },
          {
            opacity: 1,
            scale: 1,
            y: 0,
            duration: 0.9,
            ease: 'power3.out',
          },
        );

        const floatTween = gsap.to(logoEl, {
          y: -8,
          duration: 3.8,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
          delay: 0.85,
        });

        const moveX = gsap.quickTo(logoEl, 'x', { duration: 0.65, ease: 'power3.out' });
        const moveRot = gsap.quickTo(logoEl, 'rotation', { duration: 0.75, ease: 'power3.out' });

        const handlePointerMove = (e: PointerEvent) => {
          if (e.pointerType === 'touch') return;
          const rect = stageEl.getBoundingClientRect();
          const normX = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
          const normY = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
          moveX(normX * 12);
          moveRot(normX * 1.4);
          stage3DRef.current?.setPointer(normX, -normY);
        };

        const handlePointerLeave = () => {
          moveX(0);
          moveRot(0);
          stage3DRef.current?.setPointer(0, 0);
        };

        stageEl.addEventListener('pointermove', handlePointerMove, { passive: true });
        stageEl.addEventListener('pointerleave', handlePointerLeave);

        return () => {
          stageEl.removeEventListener('pointermove', handlePointerMove);
          stageEl.removeEventListener('pointerleave', handlePointerLeave);
          tl.kill();
          floatTween.kill();
        };
      },
    );

    return () => {
      mm.revert();
    };
  }, []);

  return (
    <div
      ref={stageRef}
      className="relative size-full overflow-hidden bg-canvas flex items-center justify-center select-none"
    >
      {/* Subtle studio dual-tone CSS backdrop shown immediately before WebGL initializes or on fallback */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ${
          fallbackActive ? 'opacity-100' : 'opacity-85'
        } bg-[radial-gradient(ellipse_48%_46%_at_38%_50%,rgba(255,106,0,0.16),transparent_68%),radial-gradient(ellipse_48%_46%_at_62%_50%,rgba(0,194,255,0.16),transparent_68%)]`}
      />

      {/* Dedicated empty WebGL mount container (no backdrop-filter over canvas) */}
      <div
        ref={canvasMountRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full"
      />

      {/* Centered large Velox logo — the sole visual element on the initial screen */}
      <div ref={logoWrapRef} className="relative z-10 flex items-center justify-center p-4">
        <button
          type="button"
          onClick={onOpenFile}
          aria-label="Abrir video o audio"
          className="group relative flex items-center justify-center rounded-3xl cursor-pointer transition-transform duration-200 ease-out hover:scale-[1.03] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 focus-visible:ring-offset-4 focus-visible:ring-offset-canvas"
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
