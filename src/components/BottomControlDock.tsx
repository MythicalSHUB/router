import { useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Droplets,
  Eye,
  EyeOff,
  Fan,
  Hand,
  Lightbulb,
  LightbulbOff,
  Maximize2,
  Music,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AudioChannelConfig,
  CameraPreset,
  HandTrackingStatus,
  RequestLogEntry,
  RouterSummary,
  ServerNodeState,
  SimControlState,
} from '../types/router';

type DockTab = 'controls' | 'nodes' | 'audio' | 'stream';

interface BottomControlDockProps {
  controls: SimControlState;
  nodes: ServerNodeState[];
  logs: RequestLogEntry[];
  summary: RouterSummary;
  selectedId: string | null;
  collapsed: boolean;
  handStatus: HandTrackingStatus;
  onToggleCollapse: () => void;
  onToggleHandControl: () => void;
  onToggleRoomLights: () => void;
  onFocusSwitchboard: () => void;
  onReconnect: () => void;
  onZoomStep: (dir: 'in' | 'out') => void;
  onTogglePause: () => void;
  onToggleAutoOrbit: () => void;
  onToggleLabels: () => void;
  onToggleSound: () => void;
  onToggleAudioChannel: (key: keyof AudioChannelConfig) => void;
  onSelectCameraPreset: (preset: CameraPreset) => void;
  onSelectEntity: (id: string | null) => void;
  onFocusEntity: (id: string) => void;
  onOpenScreen: (id: string) => void;
}

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'orbital', label: 'Data Hall' },
  { id: 'core', label: 'Main Server' },
  { id: 'tactical', label: 'Overview' },
  { id: 'low-angle', label: 'Roof View' },
];

export function BottomControlDock({
  controls,
  nodes,
  logs,
  summary,
  selectedId,
  collapsed,
  handStatus,
  onToggleCollapse,
  onToggleHandControl,
  onToggleRoomLights,
  onFocusSwitchboard,
  onReconnect,
  onZoomStep,
  onTogglePause,
  onToggleAutoOrbit,
  onToggleLabels,
  onToggleSound,
  onToggleAudioChannel,
  onSelectCameraPreset,
  onSelectEntity,
  onFocusEntity,
  onOpenScreen,
}: BottomControlDockProps) {
  const [activeTab, setActiveTab] = useState<DockTab>('controls');
  const [filterSelectedLogs, setFilterSelectedLogs] = useState(false);

  const selectedNode =
    selectedId && selectedId !== 'router'
      ? nodes.find((n) => n.id === selectedId) ?? null
      : null;
  const isRouterSelected = selectedId === 'router';
  const handActive = handStatus === 'active' || handStatus === 'initializing';

  const visibleLogs =
    filterSelectedLogs && selectedNode
      ? logs.filter((l) => l.routes[selectedNode.id] !== undefined)
      : logs;

  const connLabel =
    summary.connectionStatus === 'live'
      ? 'LIVE'
      : summary.connectionStatus === 'connecting'
        ? 'SYNC'
        : summary.connectionStatus === 'reconnecting'
          ? 'RETRY'
          : 'ERR';

  return (
    <div
      data-hand-ui="true"
      className={`fixed bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center transition-all duration-200 ${
        handActive ? 'w-[min(800px,calc(92vw-220px))]' : 'w-[min(880px,95vw)]'
      }`}
    >
      {/* Compact Collapse / Expand Handle */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
        className="pointer-events-auto mb-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-slate-950/65 backdrop-blur-md border border-white/12 text-[10.5px] font-medium text-slate-300 hover:text-white hover:border-blue-400/50 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
      >
        {collapsed ? (
          <>
            <ChevronUp className="w-3 h-3 text-blue-400" aria-hidden="true" />
            <span>Controls</span>
            <span className="text-slate-500 font-mono">(H)</span>
          </>
        ) : (
          <>
            <ChevronDown className="w-3 h-3 text-blue-400" aria-hidden="true" />
            <span>Hide</span>
            <span className="text-slate-500 font-mono">(H)</span>
          </>
        )}
      </button>

      {/* Main Compact Frosted-Glass Dock Container */}
      <div
        className={`w-full pointer-events-auto rounded-lg bg-slate-950/65 backdrop-blur-md border border-white/12 shadow-2xl transition-transform duration-200 ease-out overflow-hidden ${
          collapsed
            ? 'translate-y-[120%] opacity-0 pointer-events-none h-0 border-0'
            : 'translate-y-0 opacity-100'
        }`}
      >
        {/* Active Hand Gesture Cheat Sheet Strip */}
        {handStatus === 'active' && (
          <div className="px-3 py-1 bg-white/[0.04] border-b border-white/10 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[10px] text-slate-300">
            <span>
              <strong className="text-emerald-300 font-medium">Point &amp; Pinch:</strong> Click Buttons / 3D Screens
            </span>
            <span>
              <strong className="text-amber-300 font-medium">2 Hands:</strong> Zoom In/Out
            </span>
            <span>
              <strong className="text-blue-300 font-medium">Open Hand:</strong> Orbit / Roof
            </span>
            <span>
              <strong className="text-amber-300 font-medium">Double-Pinch:</strong> Focus Rack
            </span>
            <span>
              <strong className="text-blue-300 font-medium">2 Fingers:</strong> Height
            </span>
          </div>
        )}

        {/* Contextual Selected Entity Strip */}
        {(selectedNode || isRouterSelected) && (
          <div className="px-3 py-1.5 bg-white/[0.04] border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
            {isRouterSelected ? (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="font-display font-semibold text-amber-300 text-sm tracking-wide">
                    SWARM MAIN ROUTER
                  </span>
                  <span className="text-slate-400 font-mono text-[11px]">
                    SEQ #{summary.seq.toLocaleString()} · {summary.onlineNodes}/{summary.totalNodes} online
                  </span>
                  <span className="font-mono tabular-nums text-slate-200 text-[11px]">
                    Load {summary.coreLoad}% · {summary.requests1m}/1m · Q:{summary.totalInQueue}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenScreen('router')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/20 border border-sky-400/50 hover:bg-sky-500/30 text-[11px] font-medium text-sky-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Maximize2 className="w-3 h-3 text-sky-300" aria-hidden="true" />
                    <span>Full Screen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onFocusEntity('router')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 border border-amber-500/40 hover:border-amber-400 text-[11px] text-amber-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Crosshair className="w-3 h-3 text-amber-400" aria-hidden="true" />
                    <span>Inspect</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectCameraPreset('orbital')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 border border-white/10 hover:border-white/25 text-[11px] text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ZoomOut className="w-3 h-3 text-slate-300" aria-hidden="true" />
                    <span>Zoom Out</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectEntity(null)}
                    aria-label="Close inspector"
                    className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            ) : selectedNode ? (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="font-display font-semibold text-white text-sm">
                    {selectedNode.code} · {selectedNode.name}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {selectedNode.health.toUpperCase()}
                    {selectedNode.paused ? ' · PAUSED' : ''}
                    {!selectedNode.takesNewWork && selectedNode.online ? ' · DRAIN' : ''}
                  </span>
                  <span className="font-mono tabular-nums text-slate-200 text-[11px]">
                    Load{' '}
                    <span
                      className={
                        !selectedNode.online
                          ? 'text-rose-400 font-semibold'
                          : selectedNode.status === 'overloaded'
                            ? 'text-rose-400 font-semibold'
                            : selectedNode.status === 'elevated' || selectedNode.paused
                              ? 'text-amber-300 font-semibold'
                              : 'text-emerald-300 font-semibold'
                      }
                    >
                      {selectedNode.online ? `${Math.round(selectedNode.load)}%` : 'DOWN'}
                    </span>
                    {' · '}
                    Q:{selectedNode.inQueue} · Share {selectedNode.idSharePct.toFixed(1)}% ·{' '}
                    {selectedNode.workItems1m} u/1m
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenScreen(selectedNode.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/20 border border-sky-400/50 hover:bg-sky-500/30 text-[11px] font-medium text-sky-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Maximize2 className="w-3 h-3 text-sky-300" aria-hidden="true" />
                    <span>Full Screen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onFocusEntity(selectedNode.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 border border-white/10 hover:border-blue-400/60 text-[11px] text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Crosshair className="w-3 h-3 text-blue-400" aria-hidden="true" />
                    <span>Focus</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectEntity(null)}
                    aria-label="Close inspector"
                    className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* Compact Navigation Strip + Live Connection, Lights, Hands & Audio Controls */}
        <div className="px-3 py-1.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1" role="tablist" aria-label="Dashboard panels">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'controls'}
              onClick={() => setActiveTab('controls')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'controls'
                  ? 'bg-white/12 text-blue-300 border border-blue-400/35'
                  : 'text-slate-400 hover:text-slate-100 border border-transparent'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
              <span>Controls</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'nodes'}
              onClick={() => setActiveTab('nodes')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'nodes'
                  ? 'bg-white/12 text-blue-300 border border-blue-400/35'
                  : 'text-slate-400 hover:text-slate-100 border border-transparent'
              }`}
            >
              <Server className="w-3 h-3" aria-hidden="true" />
              <span>Nodes ({summary.onlineNodes}/{summary.totalNodes})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'audio'}
              onClick={() => setActiveTab('audio')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'audio'
                  ? 'bg-white/12 text-blue-300 border border-blue-400/35'
                  : 'text-slate-400 hover:text-slate-100 border border-transparent'
              }`}
            >
              <Volume2 className="w-3 h-3" aria-hidden="true" />
              <span>Audio</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'stream'}
              onClick={() => setActiveTab('stream')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'stream'
                  ? 'bg-white/12 text-blue-300 border border-blue-400/35'
                  : 'text-slate-400 hover:text-slate-100 border border-transparent'
              }`}
            >
              <Activity className="w-3 h-3" aria-hidden="true" />
              <span>Logs</span>
            </button>
          </div>

          {/* Compact Utility Actions */}
          <div className="flex items-center gap-1 shrink-0 flex-wrap">
            {/* Live Swarm WS Status & Reconnect */}
            <button
              type="button"
              onClick={onReconnect}
              title={`Connected to ${summary.endpointUrl} — click to reconnect`}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap border ${
                summary.connectionStatus === 'live'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25'
                  : summary.connectionStatus === 'error'
                    ? 'bg-rose-500/20 text-rose-200 border-rose-500/45 hover:bg-rose-500/30'
                    : 'bg-amber-500/15 text-amber-200 border-amber-400/40 hover:bg-amber-500/25'
              }`}
            >
              {summary.connectionStatus === 'live' ? (
                <Wifi className="w-3 h-3" aria-hidden="true" />
              ) : (
                <WifiOff className="w-3 h-3" aria-hidden="true" />
              )}
              <span>{connLabel}</span>
            </button>

            {/* Real Automatic Traffic Spike Indicator (Only highlighted on real load spike) */}
            {summary.spikeActive && (
              <span
                title={summary.spikeReason ?? 'Live traffic spike detected'}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-mono font-semibold bg-rose-500/25 text-rose-200 border border-rose-400/50 whitespace-nowrap"
              >
                <Zap className="w-3 h-3" aria-hidden="true" />
                <span>SPIKE</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => onOpenScreen('router')}
              title="Open Main Router telemetry full-screen"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-sky-500/15 text-sky-200 border border-sky-400/35 hover:bg-sky-500/25 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Maximize2 className="w-3 h-3" aria-hidden="true" />
              <span className="hidden sm:inline">Main Screen</span>
            </button>

            <button
              type="button"
              onClick={onToggleRoomLights}
              title="Toggle Room Lights (L) or click 3D Wall Switchboard"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                controls.roomLightsOn
                  ? 'bg-amber-400/20 text-amber-200 border border-amber-400/45 hover:bg-amber-400/30'
                  : 'bg-white/5 text-slate-400 border border-white/10 hover:text-white'
              }`}
            >
              {controls.roomLightsOn ? (
                <Lightbulb className="w-3 h-3" aria-hidden="true" />
              ) : (
                <LightbulbOff className="w-3 h-3" aria-hidden="true" />
              )}
              <span>Lights: {controls.roomLightsOn ? 'On' : 'Off'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleHandControl}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                handActive
                  ? 'bg-amber-400/20 text-amber-200 border border-amber-400/50 hover:bg-amber-400/30'
                  : 'bg-blue-500/20 text-blue-200 border border-blue-400/40 hover:bg-blue-500/30'
              }`}
            >
              <Hand className="w-3 h-3" aria-hidden="true" />
              <span>
                {handStatus === 'initializing'
                  ? 'Cam...'
                  : handStatus === 'active'
                    ? 'Hands: On'
                    : 'Hands'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onZoomStep('in')}
              title="Zoom In"
              aria-label="Zoom in"
              className="p-1 rounded bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onZoomStep('out')}
              title="Zoom Out"
              aria-label="Zoom out"
              className="p-1 rounded bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onTogglePause}
              title={controls.paused ? 'Resume visual pulses' : 'Pause visual pulses'}
              className="p-1 rounded bg-white/5 border border-white/10 hover:border-white/25 text-slate-200 transition-colors cursor-pointer"
              aria-label={controls.paused ? 'Resume visual updates' : 'Pause visual updates'}
            >
              {controls.paused ? (
                <Play className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Pause className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={onToggleLabels}
              title="Toggle optional floating labels"
              aria-label="Toggle optional floating labels"
              className={`p-1 rounded border transition-colors cursor-pointer ${
                controls.showLabels
                  ? 'bg-white/12 border-blue-400/40 text-blue-300'
                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              {controls.showLabels ? (
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={onToggleSound}
              title="Toggle master audio (Buzzer, Fans, Pipes, SFX)"
              aria-label="Toggle master audio"
              className={`p-1 rounded border transition-colors cursor-pointer ${
                controls.soundEnabled
                  ? 'bg-white/12 border-emerald-400/45 text-emerald-300'
                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              {controls.soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Compact Tab Panel Content */}
        <div className="px-3 py-2">
          {activeTab === 'controls' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
              {/* Real Live Swarm Cluster Telemetry Summary */}
              <div className="lg:col-span-7 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-slate-400">
                    Swarm Live Feed · <span className="font-mono text-slate-300">swarm.kouzu.in</span>
                  </span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    SEQ #{summary.seq.toLocaleString()}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5 font-mono tabular-nums">
                  <div className="px-2 py-1 rounded bg-black/45 border border-white/10">
                    <div className="text-[9px] text-slate-400">REQ / 1M</div>
                    <div className="text-xs font-semibold text-white">
                      {summary.requests1m.toLocaleString()}
                    </div>
                  </div>
                  <div className="px-2 py-1 rounded bg-black/45 border border-white/10">
                    <div className="text-[9px] text-slate-400">TOTAL</div>
                    <div className="text-xs font-semibold text-sky-300 truncate">
                      {summary.requestsTotal.toLocaleString()}
                    </div>
                  </div>
                  <div className="px-2 py-1 rounded bg-black/45 border border-white/10">
                    <div className="text-[9px] text-slate-400">IN QUEUE</div>
                    <div className="text-xs font-semibold text-amber-300">
                      {summary.totalInQueue.toLocaleString()}
                    </div>
                  </div>
                  <div className="px-2 py-1 rounded bg-black/45 border border-white/10">
                    <div className="text-[9px] text-slate-400">LOAD</div>
                    <div
                      className={`text-xs font-semibold ${
                        summary.spikeActive || summary.coreLoad >= 82
                          ? 'text-rose-300'
                          : summary.coreLoad >= 58
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {summary.coreLoad}%
                    </div>
                  </div>
                  <div className="px-2 py-1 rounded bg-black/45 border border-white/10">
                    <div className="text-[9px] text-slate-400">ONLINE</div>
                    <div className="text-xs font-semibold text-emerald-300">
                      {summary.onlineNodes}/{summary.totalNodes}
                    </div>
                  </div>
                </div>
              </div>

              {/* Camera & Room Navigation */}
              <div className="lg:col-span-5 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-medium text-slate-400">Camera &amp; Room</span>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={onFocusSwitchboard}
                      className="text-[10px] font-medium text-amber-300 hover:text-amber-200 transition-colors cursor-pointer"
                    >
                      Wall Switchboard
                    </button>
                    <button
                      type="button"
                      onClick={onToggleAutoOrbit}
                      className={`text-[10px] font-medium transition-colors cursor-pointer ${
                        controls.autoOrbit ? 'text-blue-300' : 'text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      Orbit: {controls.autoOrbit ? 'On' : 'Off'}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-1 p-0.5 rounded bg-black/45 border border-white/10">
                  {CAMERA_PRESETS.map((cam) => (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() => onSelectCameraPreset(cam.id)}
                      className={`px-1.5 py-1.5 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap truncate cursor-pointer ${
                        controls.cameraPreset === cam.id
                          ? 'bg-white/15 text-white'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {cam.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-300">
                  Server-room mechanical acoustics &amp; sound mixer
                </span>
                <button
                  type="button"
                  onClick={onToggleSound}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                    controls.soundEnabled
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/45'
                      : 'bg-white/10 text-slate-200 border border-white/15 hover:border-blue-400/45'
                  }`}
                >
                  {controls.soundEnabled ? (
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{controls.soundEnabled ? 'Master Audio: ON' : 'Enable Room Audio'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <button
                  type="button"
                  onClick={() => onToggleAudioChannel('beeps')}
                  className={`flex items-center justify-between gap-1.5 px-2 py-2 rounded border text-left transition-colors cursor-pointer ${
                    controls.audioChannels.beeps && controls.soundEnabled
                      ? 'bg-cyan-500/18 border-cyan-400/50 text-cyan-100'
                      : 'bg-black/40 border-white/10 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Radio className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold truncate">Request Buzzer</div>
                      <div className="text-[9px] opacity-75 truncate">Live request cadence</div>
                    </div>
                  </div>
                  <span className="font-mono text-[9.5px]">
                    {controls.audioChannels.beeps ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleAudioChannel('fans')}
                  className={`flex items-center justify-between gap-1.5 px-2 py-2 rounded border text-left transition-colors cursor-pointer ${
                    controls.audioChannels.fans && controls.soundEnabled
                      ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-100'
                      : 'bg-black/40 border-white/10 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Fan className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold truncate">Turbine &amp; Fans</div>
                      <div className="text-[9px] opacity-75 truncate">Load-reactive RPM</div>
                    </div>
                  </div>
                  <span className="font-mono text-[9.5px]">
                    {controls.audioChannels.fans ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleAudioChannel('pipes')}
                  className={`flex items-center justify-between gap-1.5 px-2 py-2 rounded border text-left transition-colors cursor-pointer ${
                    controls.audioChannels.pipes && controls.soundEnabled
                      ? 'bg-blue-500/15 border-blue-400/45 text-blue-100'
                      : 'bg-black/40 border-white/10 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Droplets className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold truncate">Cooling Pipes</div>
                      <div className="text-[9px] opacity-75 truncate">Chiller &amp; pump hum</div>
                    </div>
                  </div>
                  <span className="font-mono text-[9.5px]">
                    {controls.audioChannels.pipes ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleAudioChannel('sfx')}
                  className={`flex items-center justify-between gap-1.5 px-2 py-2 rounded border text-left transition-colors cursor-pointer ${
                    controls.audioChannels.sfx && controls.soundEnabled
                      ? 'bg-amber-500/15 border-amber-400/45 text-amber-100'
                      : 'bg-black/40 border-white/10 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold truncate">Breaker &amp; Cables</div>
                      <div className="text-[9px] opacity-75 truncate">Switch, click, thump</div>
                    </div>
                  </div>
                  <span className="font-mono text-[9.5px]">
                    {controls.audioChannels.sfx ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleAudioChannel('music')}
                  className={`flex items-center justify-between gap-1.5 px-2 py-2 rounded border text-left transition-colors cursor-pointer ${
                    controls.audioChannels.music && controls.soundEnabled
                      ? 'bg-indigo-500/20 border-indigo-400/45 text-indigo-100'
                      : 'bg-black/40 border-white/10 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Music className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold truncate">Ambient Music</div>
                      <div className="text-[9px] opacity-75 truncate">Optional synth pad</div>
                    </div>
                  </div>
                  <span className="font-mono text-[9.5px]">
                    {controls.audioChannels.music ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'nodes' && (
            <div className="max-h-40 overflow-y-auto pr-0.5">
              {nodes.length === 0 ? (
                <div className="py-6 text-center text-xs font-mono text-slate-400 flex items-center justify-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                  <span>Connecting to live Swarm instances...</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {nodes.map((node) => {
                    const isSelected = selectedId === node.id;
                    const loadBarColor = !node.online
                      ? 'bg-slate-700'
                      : node.paused
                        ? 'bg-amber-400'
                        : node.status === 'overloaded'
                          ? 'bg-rose-500'
                          : node.status === 'elevated'
                            ? 'bg-amber-400'
                            : 'bg-emerald-400';

                    const statusLabel = !node.online
                      ? node.health.toUpperCase()
                      : node.paused
                        ? 'PAUSED'
                        : node.status === 'overloaded'
                          ? 'HIGH'
                          : node.status === 'elevated'
                            ? 'BUSY'
                            : 'ONLINE';

                    return (
                      <div
                        key={node.id}
                        className={`rounded-lg p-2 border transition-colors flex flex-col gap-1.5 ${
                          isSelected
                            ? 'bg-white/10 border-blue-400/70'
                            : 'bg-black/45 border-white/10 hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => onFocusEntity(node.id)}
                            className="text-left min-w-0 cursor-pointer focus-visible:outline-none focus-visible:text-blue-300"
                          >
                            <div className="font-mono text-[11px] font-semibold text-slate-100 truncate">
                              {node.code}
                            </div>
                            <div className="text-[9.5px] text-slate-400 truncate">
                              {node.name}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenScreen(node.id)}
                            title={`Open ${node.code} screen full-screen`}
                            aria-label={`Open ${node.name} screen full-screen`}
                            className="p-1 rounded bg-white/5 text-sky-300 hover:bg-sky-500/20 hover:text-sky-200 transition-colors cursor-pointer shrink-0"
                          >
                            <Maximize2 className="w-3 h-3" />
                          </button>
                        </div>

                        <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${loadBarColor}`}
                            style={{ width: `${node.online ? Math.round(node.load) : 0}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[9.5px] font-mono tabular-nums">
                          <span
                            className={
                              !node.online
                                ? 'text-rose-400'
                                : node.paused || node.status === 'elevated'
                                  ? 'text-amber-300'
                                  : node.status === 'overloaded'
                                    ? 'text-rose-300'
                                    : 'text-emerald-300'
                            }
                          >
                            {statusLabel}
                          </span>
                          <span className="text-slate-300">
                            Q:{node.inQueue} · {node.idSharePct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'stream' && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  Real live routing events streamed from <span className="font-mono text-slate-300">wss://swarm.kouzu.in/ws/swarm</span>
                </span>
                {selectedNode && (
                  <button
                    type="button"
                    onClick={() => setFilterSelectedLogs((v) => !v)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      filterSelectedLogs
                        ? 'bg-blue-500/20 text-blue-200 border border-blue-400/40'
                        : 'bg-white/5 text-slate-300 hover:text-white'
                    }`}
                  >
                    {filterSelectedLogs ? `Showing ${selectedNode.code} only` : `Filter by ${selectedNode.code}`}
                  </button>
                )}
              </div>

              <div className="max-h-32 overflow-y-auto rounded border border-white/10 bg-black/55">
                <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
                  <thead className="sticky top-0 bg-slate-950 text-slate-400 border-b border-white/10">
                    <tr>
                      <th className="py-1 px-2.5 font-medium">Seq</th>
                      <th className="py-1 px-2.5 font-medium">Time</th>
                      <th className="py-1 px-2.5 font-medium">Type</th>
                      <th className="py-1 px-2.5 font-medium">Routes</th>
                      <th className="py-1 px-2.5 font-medium text-right">Units</th>
                      <th className="py-1 px-2.5 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {visibleLogs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-5 text-center text-slate-500 font-sans">
                          Waiting for live Swarm routing events...
                        </td>
                      </tr>
                    ) : (
                      visibleLogs.slice(0, 18).map((log) => (
                        <tr key={log.id} className="hover:bg-white/[0.03]">
                          <td className="py-1 px-2.5 text-slate-400 whitespace-nowrap">
                            #{log.seq}
                          </td>
                          <td className="py-1 px-2.5 text-slate-500 whitespace-nowrap">
                            {log.timestamp}
                          </td>
                          <td className="py-1 px-2.5 whitespace-nowrap">
                            <span
                              className={
                                log.front
                                  ? 'text-amber-300 font-semibold'
                                  : 'text-sky-300'
                              }
                            >
                              {log.front ? 'FRONT' : 'BATCH'}
                            </span>
                          </td>
                          <td className="py-1 px-2.5 text-slate-200 max-w-[260px] truncate">
                            {log.primaryNodeId === 'none' ? (
                              <span className="text-slate-500">unrouted</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onFocusEntity(log.primaryNodeId)}
                                className="text-sky-300 hover:underline cursor-pointer truncate"
                              >
                                {log.routeSummary}
                              </button>
                            )}
                          </td>
                          <td className="py-1 px-2.5 text-right text-slate-300 whitespace-nowrap">
                            +{log.totalUnits}
                          </td>
                          <td
                            className={`py-1 px-2.5 text-right font-medium whitespace-nowrap ${
                              log.statusCode >= 500
                                ? 'text-rose-400'
                                : log.statusCode >= 400
                                  ? 'text-amber-300'
                                  : 'text-emerald-300'
                            }`}
                          >
                            {log.statusCode}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
