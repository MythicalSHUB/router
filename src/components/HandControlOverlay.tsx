import { useEffect, useRef } from 'react';
import { HandGestureType, HandTrackingFrame, HandTrackingStatus } from '../types/router';

interface HandControlOverlayProps {
  status: HandTrackingStatus;
  errorMessage: string | null;
  frame: HandTrackingFrame;
  snappedTargetId: string | null;
  snappedTargetLabel: string | null;
  hoveredUiLabel: string | null;
  hoveredUiIsSlider: boolean;
  handClickFlash: boolean;
  reticleX: number;
  reticleY: number;
  onStop: () => void;
}

const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const GESTURE_LABELS: Record<HandGestureType, string> = {
  none: 'Show 1 or 2 hands to camera',
  'two-hand-zoom': 'Two Hands · Spread In / Close Out',
  orbit: 'Open Hand · Orbit 360°',
  point: '1 Finger · Aim UI or Server',
  'pinch-zoom': 'Pinch · Click UI / Double-Tap 3D',
  height: '2 Fingers · Camera Height',
  hold: 'Fist · Hold Position',
};

export function HandControlOverlay({
  status,
  errorMessage,
  frame,
  snappedTargetId,
  snappedTargetLabel,
  hoveredUiLabel,
  hoveredUiIsSlider,
  handClickFlash,
  reticleX,
  reticleY,
  onStop,
}: HandControlOverlayProps) {
  const skeletonCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = skeletonCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Subtle radar coordinate lines
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.1)';
    ctx.lineWidth = 1;
    for (let x = 26; x < w; x += 26) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 26; y < h; y += 26) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (!frame.detected || frame.hands.length === 0) return;

    // Draw connecting Zoom Span beam when 2 hands are detected
    if (frame.hands.length >= 2 && frame.hands[0].length >= 21 && frame.hands[1].length >= 21) {
      const pA = frame.hands[0][9];
      const pB = frame.hands[1][9];
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(pA.x * w, pA.y * h);
      ctx.lineTo(pB.x * w, pB.y * h);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Draw 21-point glowing skeletons for both hands
    for (const hand of frame.hands) {
      if (hand.length < 21) continue;
      ctx.strokeStyle = hoveredUiLabel
        ? '#34d399'
        : frame.gesture === 'two-hand-zoom' || frame.gesture === 'pinch-zoom'
          ? '#fbbf24'
          : '#60a5fa';
      ctx.lineWidth = 1.5;

      for (const [a, b] of HAND_CONNECTIONS) {
        const pA = hand[a];
        const pB = hand[b];
        ctx.beginPath();
        ctx.moveTo(pA.x * w, pA.y * h);
        ctx.lineTo(pB.x * w, pB.y * h);
        ctx.stroke();
      }

      for (let i = 0; i < hand.length; i++) {
        const lm = hand[i];
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        const isActiveTip = i === 4 || i === 8;
        ctx.beginPath();
        ctx.arc(lm.x * w, lm.y * h, isActiveTip ? 3 : isTip ? 2.2 : 1.5, 0, Math.PI * 2);
        ctx.fillStyle =
          isActiveTip && hoveredUiLabel
            ? '#34d399'
            : isActiveTip && (frame.gesture === 'pinch-zoom' || frame.gesture === 'two-hand-zoom')
              ? '#fbbf24'
              : isTip
                ? '#f0f9ff'
                : '#38bdf8';
        ctx.fill();
      }
    }
  }, [frame, hoveredUiLabel]);

  if (status === 'off') return null;

  const isOverUi = Boolean(hoveredUiLabel);
  const showReticle =
    status === 'active' &&
    frame.detected &&
    frame.handCount === 1 &&
    (isOverUi || frame.gesture === 'point' || frame.gesture === 'pinch-zoom');

  const isLocked = Boolean(snappedTargetId);
  const ringCircumference = 2 * Math.PI * 19;
  const pinchDashOffset = ringCircumference * (1 - frame.pinchStrength);

  const outerStroke = handClickFlash
    ? '#fbbf24'
    : isOverUi
      ? '#34d399'
      : frame.pinchTapPending
        ? '#fef08a'
        : isLocked
          ? '#fbbf24'
          : '#60a5fa';

  const innerStroke = handClickFlash
    ? '#fde047'
    : isOverUi
      ? '#22d3ee'
      : frame.gesture === 'pinch-zoom' || frame.pinchTapPending
        ? '#fbbf24'
        : '#7dd3fc';

  return (
    <>
      {/* Two-Hand Live Zoom Indicator Bar */}
      {status === 'active' && frame.detected && frame.gesture === 'two-hand-zoom' && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-30 pointer-events-none px-4 py-1.5 rounded-lg bg-black/90 border border-amber-400/50 flex items-center gap-3 font-mono text-xs text-amber-200">
          <span>TWO-HAND ZOOM</span>
          <div className="w-28 h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-amber-400 transition-all duration-75"
              style={{ width: `${Math.round(frame.twoHandSpread * 100)}%` }}
            />
          </div>
          <span className="text-[11px] text-slate-300">
            {frame.zoomDelta > 0.002 ? 'Zooming In' : frame.zoomDelta < -0.002 ? 'Zooming Out' : 'Hold Spread'}
          </span>
        </div>
      )}

      {/* Holographic Fingertip Targeting Reticle (works on both 3D Servers & Control Panel UI) */}
      {showReticle && (
        <div
          className="fixed top-0 left-0 z-40 pointer-events-none"
          style={{
            transform: `translate3d(${reticleX * 100}vw, ${reticleY * 100}vh, 0) translate(-50%, -50%)`,
          }}
        >
          <div className="relative flex items-center justify-center">
            <svg width="56" height="56" viewBox="0 0 56 56" className="overflow-visible">
              {handClickFlash && (
                <circle
                  cx="28"
                  cy="28"
                  r="30"
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth="2.5"
                  opacity="0.85"
                />
              )}
              <circle
                cx="28"
                cy="28"
                r={isOverUi ? 22 : 24}
                fill="none"
                stroke={outerStroke}
                strokeWidth={isOverUi || frame.pinchTapPending ? '1.9' : '1.2'}
                strokeDasharray={isOverUi || frame.pinchTapPending ? 'none' : '6 6'}
                opacity="0.95"
              />
              <circle
                cx="28"
                cy="28"
                r="19"
                fill="none"
                stroke={innerStroke}
                strokeWidth="2.4"
                strokeDasharray={ringCircumference}
                strokeDashoffset={pinchDashOffset}
                transform="rotate(-90 28 28)"
              />
              <circle
                cx="28"
                cy="28"
                r={handClickFlash ? 5 : isOverUi ? 4 : frame.pinchTapPending ? 4.2 : isLocked ? 3.5 : 2.5}
                fill={
                  handClickFlash
                    ? '#fbbf24'
                    : isOverUi
                      ? '#34d399'
                      : frame.gesture === 'pinch-zoom' || isLocked || frame.pinchTapPending
                        ? '#fbbf24'
                        : '#f0f9ff'
                }
              />
              <line x1="28" y1="6" x2="28" y2="14" stroke={outerStroke} strokeWidth="1.2" />
              <line x1="28" y1="42" x2="28" y2="50" stroke={outerStroke} strokeWidth="1.2" />
              <line x1="6" y1="28" x2="14" y2="28" stroke={outerStroke} strokeWidth="1.2" />
              <line x1="42" y1="28" x2="50" y2="28" stroke={outerStroke} strokeWidth="1.2" />
            </svg>

            <div
              className={`absolute ${
                reticleY > 0.78 ? '-top-8' : 'top-14'
              } left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded bg-black/92 border font-mono text-[10px] whitespace-nowrap ${
                isOverUi
                  ? 'border-emerald-400/75 text-emerald-200'
                  : frame.pinchTapPending
                    ? 'border-amber-400/75 text-amber-200'
                    : 'border-blue-400/40 text-blue-100'
              }`}
            >
              {isOverUi
                ? hoveredUiIsSlider
                  ? `Hold Pinch & Slide · ${hoveredUiLabel}`
                  : `Pinch to Click · ${hoveredUiLabel}`
                : frame.pinchTapPending
                  ? `${snappedTargetLabel ?? 'Target'} · Pinch again (1/2)`
                  : frame.gesture === 'pinch-zoom'
                    ? 'Double-Pinch = Select · Drag Up/Down = Zoom'
                    : isLocked && snappedTargetLabel
                      ? snappedTargetId === 'switchboard'
                        ? `${snappedTargetLabel} · Pinch to Toggle Lights`
                        : `${snappedTargetLabel} · Double-pinch to focus`
                      : 'Point at Server, Switchboard, or Control Dock'}
            </div>
          </div>
        </div>
      )}

      {/* Compact Bottom-Right Dual-Hand Skeletal Radar */}
      <div
        data-hand-ui="true"
        className="fixed bottom-4 right-4 z-20 w-56 rounded-xl bg-black/94 border border-slate-800 overflow-hidden pointer-events-auto"
      >
        <div className="px-3 py-1.5 border-b border-slate-800/90 flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-medium text-blue-300 truncate">
            {status === 'initializing'
              ? 'Starting Camera...'
              : status === 'error'
                ? 'Camera Error'
                : `Hand Radar (${frame.handCount}/2)`}
          </span>
          <button
            type="button"
            onClick={onStop}
            aria-label="Turn Hand Control Off"
            className="text-[11px] text-slate-400 hover:text-white cursor-pointer whitespace-nowrap px-1.5 py-0.5 rounded"
          >
            Off
          </button>
        </div>

        {status === 'error' ? (
          <div className="p-3 text-[11px] text-rose-300 leading-relaxed">
            {errorMessage || 'Unable to access webcam.'}
          </div>
        ) : (
          <>
            <div className="relative w-full h-28 bg-black">
              <canvas
                ref={skeletonCanvasRef}
                width={224}
                height={112}
                className="w-full h-full block"
              />
              {status === 'initializing' && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/85 text-[11px] text-slate-300 font-mono">
                  Loading 2-hand model...
                </div>
              )}
            </div>
            <div className="px-3 py-1.5 border-t border-slate-800/90 text-[11px] font-mono text-slate-200 truncate">
              {hoveredUiLabel ? `UI Target · ${hoveredUiLabel}` : GESTURE_LABELS[frame.gesture]}
            </div>
          </>
        )}
      </div>
    </>
  );
}
