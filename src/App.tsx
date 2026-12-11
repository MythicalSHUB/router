import { useCallback, useEffect, useRef, useState } from 'react';
import { BottomControlDock } from './components/BottomControlDock';
import { FullscreenScreenModal } from './components/FullscreenScreenModal';
import { HandControlOverlay } from './components/HandControlOverlay';
import { NodeLabelsOverlay } from './components/NodeLabelsOverlay';
import { Alert, AlertDescription, AlertTitle } from './components/ui/alert';
import { Button } from './components/ui/button';
import { Card } from './components/ui/card';
import { AlertFill, RefreshFill } from './components/ui/filled-icons';
import { TooltipProvider } from './components/ui/tooltip';
import { HandGestureController } from './engine/HandGestureController';
import { RouterSimulation } from './engine/RouterSimulation';
import { SoundEngine } from './engine/SoundEngine';
import { RouterSceneController } from './scene/RouterSceneController';
import {
  AudioChannelConfig,
  CameraPreset,
  HandTrackingFrame,
  HandTrackingStatus,
  ProjectedLabel,
  RequestLogEntry,
  RouterSummary,
  ServerNodeState,
  SimControlState,
} from './types/router';

const EMPTY_HAND_FRAME: HandTrackingFrame = {
  detected: false,
  handCount: 0,
  gesture: 'none',
  cursorX: 0.5,
  cursorY: 0.5,
  pinchStrength: 0,
  pinchJustClicked: false,
  pinchDoubleClicked: false,
  pinchTapPending: false,
  deltaX: 0,
  deltaY: 0,
  zoomDelta: 0,
  heightDelta: 0,
  twoHandSpread: 0,
  hands: [],
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const simRef = useRef<RouterSimulation | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const sceneRef = useRef<RouterSceneController | null>(null);
  const handCtrlRef = useRef<HandGestureController | null>(null);

  if (!simRef.current) {
    simRef.current = new RouterSimulation();
  }
  if (!soundRef.current) {
    soundRef.current = new SoundEngine();
  }

  const [controls, setControls] = useState<SimControlState>({
    paused: false,
    autoOrbit: true,
    showLabels: false, // Live 3D telemetry LCD screens are mounted directly on every server
    soundEnabled: false,
    roomLightsOn: true, // Balanced room lighting ON by default; toggleable via 3D Wall Switchboard or L key
    fanRgbOn: true, // Animated RGB lighting on all server, ceiling & PC fans; toggleable via Dock or G key
    audioChannels: {
      fans: true,
      pipes: true,
      beeps: true,
      sfx: true,
      music: false,
    },
    cameraPreset: 'orbital',
  });

  const [nodes, setNodes] = useState<ServerNodeState[]>(() =>
    simRef.current!.nodes.map((n) => ({ ...n }))
  );
  const [logs, setLogs] = useState<RequestLogEntry[]>(() => [...simRef.current!.logs]);
  const [summary, setSummary] = useState<RouterSummary>(() => simRef.current!.getSummary());
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [fullscreenScreenId, setFullscreenScreenId] = useState<string | null>(null);
  const fullscreenScreenRef = useRef<string | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [webglError, setWebglError] = useState(false);

  useEffect(() => {
    fullscreenScreenRef.current = fullscreenScreenId;
  }, [fullscreenScreenId]);

  // Two-Hand & One-Hand Webcam Gesture Control state
  const [handStatus, setHandStatus] = useState<HandTrackingStatus>('off');
  const [handError, setHandError] = useState<string | null>(null);
  const [handFrame, setHandFrame] = useState<HandTrackingFrame>(EMPTY_HAND_FRAME);
  const [handSnappedId, setHandSnappedId] = useState<string | null>(null);
  const [hoveredUiLabel, setHoveredUiLabel] = useState<string | null>(null);
  const [hoveredUiIsSlider, setHoveredUiIsSlider] = useState(false);
  const [handClickFlash, setHandClickFlash] = useState(false);
  const [reticlePos, setReticlePos] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.5 });

  const hoveredUiElRef = useRef<HTMLElement | null>(null);
  const clickFlashTimerRef = useRef<number | null>(null);
  const clearHandUiHover = useCallback(() => {
    if (hoveredUiElRef.current) {
      hoveredUiElRef.current.removeAttribute('data-hand-hover');
      hoveredUiElRef.current.removeAttribute('data-hand-click');
      hoveredUiElRef.current = null;
    }
    setHoveredUiLabel(null);
    setHoveredUiIsSlider(false);
  }, []);

  useEffect(() => {
    const container = canvasMountRef.current;
    const sim = simRef.current!;
    const sound = soundRef.current!;
    if (!container) return;

    let controller: RouterSceneController | null = null;
    try {
      controller = new RouterSceneController(container, sim, sound, {
        onSelectEntity: (id) => setSelectedId(id),
        onHoverEntity: (id) => setHoveredId(id),
        onLabelsUpdate: (nextLabels) => setLabels(nextLabels),
        onToggleRoomLights: (nextOn) =>
          setControls((prev) => ({ ...prev, roomLightsOn: nextOn })),
        onOpenScreen: (targetId) => setFullscreenScreenId(targetId),
        onContextLost: (lost) => setWebglError(lost),
      });
      sceneRef.current = controller;
    } catch {
      setWebglError(true);
    }

    // Immediate UI sync whenever live Swarm cluster topology changes (e.g. initial snapshot)
    const unsubTopology = sim.onTopologyChange((liveNodes) => {
      setNodes(liveNodes.map((n) => ({ ...n })));
      setLogs([...sim.logs]);
      setSummary(sim.getSummary());
    });

    const extractControlLabel = (el: HTMLElement): string => {
      const raw =
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        el.textContent?.replace(/\s+/g, ' ').trim() ||
        'Control';
      return raw.length > 28 ? `${raw.slice(0, 27)}…` : raw;
    };

    const handCtrl = new HandGestureController(
      (frame) => {
        setHandFrame(frame);

        // Live DOM Hit-Testing so the user can point & pinch-click any Control Panel or Modal button
        let hitControl: HTMLElement | null = null;
        if (frame.detected && frame.handCount === 1) {
          const px = frame.cursorX * window.innerWidth;
          const py = frame.cursorY * window.innerHeight;
          const stack = document.elementsFromPoint(px, py);
          for (const node of stack) {
            if (!(node instanceof HTMLElement)) continue;
            const uiRoot = node.closest('[data-hand-ui="true"]');
            if (!uiRoot) continue;
            const interactive = node.closest(
              'button:not(:disabled), [role="switch"]:not([aria-disabled="true"]), [role="tab"]:not([aria-disabled="true"])'
            );
            if (interactive instanceof HTMLElement && uiRoot.contains(interactive)) {
              hitControl = interactive;
              break;
            }
          }
        }

        if (hitControl !== hoveredUiElRef.current) {
          if (hoveredUiElRef.current) {
            hoveredUiElRef.current.removeAttribute('data-hand-hover');
            hoveredUiElRef.current.removeAttribute('data-hand-click');
          }
          hoveredUiElRef.current = hitControl;
          if (hitControl) {
            hitControl.setAttribute('data-hand-hover', 'true');
            setHoveredUiLabel(extractControlLabel(hitControl));
            setHoveredUiIsSlider(false);
          } else {
            setHoveredUiLabel(null);
            setHoveredUiIsSlider(false);
          }
        }

        const isOverUi = Boolean(hitControl);
        const pick = sceneRef.current?.applyHandFrame(frame, isOverUi);

        if (hitControl) {
          setHandSnappedId(null);
          setReticlePos({ x: frame.cursorX, y: frame.cursorY });

          if (frame.pinchJustClicked) {
            hitControl.setAttribute('data-hand-click', 'true');
            hitControl.click();
            soundRef.current?.playUiClick();
            setHandClickFlash(true);
            if (clickFlashTimerRef.current) window.clearTimeout(clickFlashTimerRef.current);
            const clickedEl = hitControl;
            clickFlashTimerRef.current = window.setTimeout(() => {
              clickedEl.removeAttribute('data-hand-click');
              setHandClickFlash(false);
            }, 220);
          }
        } else if (pick) {
          setHandSnappedId(pick.hoveredId);
          setReticlePos({
            x: pick.snappedScreenX !== null ? pick.snappedScreenX : frame.cursorX,
            y: pick.snappedScreenY !== null ? pick.snappedScreenY : frame.cursorY,
          });
        }
      },
      (errMsg) => {
        clearHandUiHover();
        setHandError(errMsg);
        setHandStatus('error');
        sceneRef.current?.setHandControlActive(false);
      }
    );
    handCtrlRef.current = handCtrl;

    const uiTimer = window.setInterval(() => {
      setNodes(sim.nodes.map((n) => ({ ...n })));
      setLogs([...sim.logs]);
      setSummary(sim.getSummary());
    }, 250);

    return () => {
      unsubTopology();
      window.clearInterval(uiTimer);
      if (clickFlashTimerRef.current) window.clearTimeout(clickFlashTimerRef.current);
      clearHandUiHover();
      handCtrl.dispose();
      handCtrlRef.current = null;
      controller?.dispose();
      sceneRef.current = null;
      sim.dispose();
      sound.dispose();
    };
  }, [clearHandUiHover]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((c) => !c);
      } else if (e.key === 'l' || e.key === 'L') {
        sceneRef.current?.toggleRoomLights(true);
      } else if (e.key === 'g' || e.key === 'G') {
        setControls((prev) => {
          const next = !prev.fanRgbOn;
          sceneRef.current?.setFanRgb(next);
          soundRef.current?.playUiClick();
          return { ...prev, fanRgbOn: next };
        });
      } else if (e.key === 'r' || e.key === 'R') {
        sceneRef.current?.resetView();
        setSelectedId(null);
        setHoveredId(null);
        setFullscreenScreenId(null);
        if (simRef.current) simRef.current.paused = false;
        setControls((prev) => ({
          ...prev,
          paused: false,
          autoOrbit: true,
          cameraPreset: 'orbital',
        }));
      } else if (e.code === 'Space') {
        e.preventDefault();
        setControls((prev) => {
          const nextPaused = !prev.paused;
          if (simRef.current) simRef.current.paused = nextPaused;
          return { ...prev, paused: nextPaused };
        });
      } else if (e.key === '1') {
        sceneRef.current?.setCameraPreset('orbital');
        setControls((prev) => ({ ...prev, cameraPreset: 'orbital' }));
      } else if (e.key === '2') {
        sceneRef.current?.setCameraPreset('core');
        setControls((prev) => ({ ...prev, cameraPreset: 'core' }));
      } else if (e.key === '3') {
        sceneRef.current?.setCameraPreset('tactical');
        setControls((prev) => ({ ...prev, cameraPreset: 'tactical' }));
      } else if (e.key === '4') {
        sceneRef.current?.setCameraPreset('low-angle');
        setControls((prev) => ({ ...prev, cameraPreset: 'low-angle' }));
      } else if (e.key === '+' || e.key === '=') {
        sceneRef.current?.zoomByStep('in');
      } else if (e.key === '-' || e.key === '_') {
        sceneRef.current?.zoomByStep('out');
      } else if (e.key === 'Escape') {
        if (fullscreenScreenRef.current) {
          setFullscreenScreenId(null);
          return;
        }
        setSelectedId(null);
        sceneRef.current?.setSelectedEntity(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleHandControl = useCallback(async () => {
    const ctrl = handCtrlRef.current;
    if (!ctrl) return;

    if (handStatus === 'active' || handStatus === 'initializing') {
      ctrl.stop();
      clearHandUiHover();
      setHandStatus('off');
      setHandError(null);
      setHandSnappedId(null);
      sceneRef.current?.setHandControlActive(false);
      return;
    }

    setHandError(null);
    setHandStatus('initializing');
    const started = await ctrl.start();
    if (started) {
      setHandStatus('active');
      sceneRef.current?.setHandControlActive(true);
    }
  }, [handStatus, clearHandUiHover]);

  const handleStopHandControl = useCallback(() => {
    handCtrlRef.current?.stop();
    clearHandUiHover();
    setHandStatus('off');
    setHandError(null);
    setHandSnappedId(null);
    sceneRef.current?.setHandControlActive(false);
  }, [clearHandUiHover]);

  const handleReconnect = useCallback(() => {
    simRef.current?.reconnectNow();
    if (simRef.current) {
      setSummary(simRef.current.getSummary());
    }
  }, []);

  const handleResetView = useCallback(() => {
    sceneRef.current?.resetView();
    setSelectedId(null);
    setHoveredId(null);
    setFullscreenScreenId(null);
    if (simRef.current) simRef.current.paused = false;
    setControls((prev) => ({
      ...prev,
      paused: false,
      autoOrbit: true,
      cameraPreset: 'orbital',
    }));
    soundRef.current?.playSelectWhoosh();
  }, []);

  const handleToggleRoomLights = useCallback(() => {
    sceneRef.current?.toggleRoomLights(true);
  }, []);

  const handleToggleFanRgb = useCallback(() => {
    setControls((prev) => {
      const next = !prev.fanRgbOn;
      sceneRef.current?.setFanRgb(next);
      soundRef.current?.playUiClick();
      return { ...prev, fanRgbOn: next };
    });
  }, []);

  const handleFocusSwitchboard = useCallback(() => {
    sceneRef.current?.focusSwitchboard();
  }, []);

  const handleToggleAutoOrbit = useCallback(() => {
    setControls((prev) => {
      const next = !prev.autoOrbit;
      sceneRef.current?.setAutoOrbit(next);
      return { ...prev, autoOrbit: next };
    });
  }, []);

  const handleToggleSound = useCallback(() => {
    setControls((prev) => {
      const next = !prev.soundEnabled;
      soundRef.current?.setEnabled(next);
      return { ...prev, soundEnabled: next };
    });
  }, []);

  const handleToggleAudioChannel = useCallback((key: keyof AudioChannelConfig) => {
    setControls((prev) => {
      const nextChannels: AudioChannelConfig = {
        ...prev.audioChannels,
        [key]: !prev.audioChannels[key],
      };
      soundRef.current?.setChannels(nextChannels);
      if (!prev.soundEnabled && nextChannels[key]) {
        soundRef.current?.setEnabled(true);
        return { ...prev, soundEnabled: true, audioChannels: nextChannels };
      }
      return { ...prev, audioChannels: nextChannels };
    });
  }, []);

  const handleSelectCameraPreset = useCallback((preset: CameraPreset) => {
    sceneRef.current?.setCameraPreset(preset);
    setControls((prev) => ({ ...prev, cameraPreset: preset }));
  }, []);

  const handleSelectEntity = useCallback((id: string | null) => {
    setSelectedId(id);
    sceneRef.current?.setSelectedEntity(id);
  }, []);

  const handleFocusEntity = useCallback((id: string) => {
    setSelectedId(id);
    sceneRef.current?.focusEntity(id, true);
    soundRef.current?.playSelectWhoosh();
  }, []);

  const handleLabelHover = useCallback((id: string | null) => {
    setHoveredId(id);
    sceneRef.current?.setExternalHoverEntity(id);
  }, []);

  const snappedTargetLabel =
    handSnappedId === 'router'
      ? 'Swarm Main Router'
      : handSnappedId === 'switchboard'
        ? 'Room Lights Switchboard'
        : handSnappedId
          ? (() => {
              const n = nodes.find((node) => node.id === handSnappedId);
              return n ? `${n.code} · ${n.name}` : null;
            })()
          : null;

  return (
    <TooltipProvider>
      <main className="relative h-screen w-screen overflow-hidden bg-background">
        <div
          ref={canvasMountRef}
          className="absolute inset-0 h-full w-full"
          aria-label="3D Realistic Swarm Router Server Room with Fiber-Optic Cables, Cooling Pipes, and Switchboard"
        />

        {webglError && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/90 p-6 backdrop-blur-md">
            <Card className="w-full max-w-md gap-4 border-border/90 bg-popover/85 p-5">
              <Alert variant="warning">
                <AlertFill />
                <div className="flex flex-col gap-1">
                  <AlertTitle className="font-heading text-base font-semibold">
                    3D Graphics Context Unavailable
                  </AlertTitle>
                  <AlertDescription className="text-muted-foreground">
                    WebGL rendering is paused or unsupported in this browser session. Reload the
                    page or enable hardware acceleration to restore the 3D viewport.
                  </AlertDescription>
                </div>
              </Alert>
              <div className="flex justify-end">
                <Button
                  variant="default"
                  size="sm"
                  onClick={() => window.location.reload()}
                >
                  <RefreshFill className="size-3.5" />
                  <span>Reload Viewport</span>
                </Button>
              </div>
            </Card>
          </div>
        )}

        {controls.showLabels && !webglError && (
          <NodeLabelsOverlay
            labels={labels}
            selectedId={selectedId}
            hoveredId={hoveredId ?? handSnappedId}
            onSelect={handleFocusEntity}
            onHover={handleLabelHover}
          />
        )}

        <HandControlOverlay
          status={handStatus}
          errorMessage={handError}
          frame={handFrame}
          snappedTargetId={handSnappedId}
          snappedTargetLabel={snappedTargetLabel}
          hoveredUiLabel={hoveredUiLabel}
          hoveredUiIsSlider={hoveredUiIsSlider}
          handClickFlash={handClickFlash}
          reticleX={reticlePos.x}
          reticleY={reticlePos.y}
          onStop={handleStopHandControl}
        />

        <BottomControlDock
          controls={controls}
          nodes={nodes}
          summary={summary}
          selectedId={selectedId}
          collapsed={dockCollapsed}
          handStatus={handStatus}
          onToggleCollapse={() => setDockCollapsed((c) => !c)}
          onToggleHandControl={handleToggleHandControl}
          onToggleRoomLights={handleToggleRoomLights}
          onToggleFanRgb={handleToggleFanRgb}
          onFocusSwitchboard={handleFocusSwitchboard}
          onResetView={handleResetView}
          onReconnect={handleReconnect}
          onToggleAutoOrbit={handleToggleAutoOrbit}
          onToggleSound={handleToggleSound}
          onToggleAudioChannel={handleToggleAudioChannel}
          onSelectCameraPreset={handleSelectCameraPreset}
          onSelectEntity={handleSelectEntity}
          onFocusEntity={handleFocusEntity}
          onOpenScreen={setFullscreenScreenId}
        />

        <FullscreenScreenModal
          screenId={fullscreenScreenId}
          summary={summary}
          nodes={nodes}
          logs={logs}
          onSelectScreen={setFullscreenScreenId}
          onFocus3D={handleFocusEntity}
          onReconnect={handleReconnect}
          onClose={() => setFullscreenScreenId(null)}
        />
      </main>
    </TooltipProvider>
  );
}
