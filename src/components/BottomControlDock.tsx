import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Droplets,
  Fan,
  Hand,
  Lightbulb,
  LightbulbOff,
  Maximize2,
  Music,
  Radio,
  RefreshCw,
  RotateCcw,
  Server,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  AudioChannelConfig,
  CameraPreset,
  HandTrackingStatus,
  RouterSummary,
  ServerNodeState,
  SimControlState,
} from '../types/router';

type DockTab = 'view' | 'nodes' | 'audio';

interface BottomControlDockProps {
  controls: SimControlState;
  nodes: ServerNodeState[];
  summary: RouterSummary;
  selectedId: string | null;
  collapsed: boolean;
  handStatus: HandTrackingStatus;
  onToggleCollapse: () => void;
  onToggleHandControl: () => void;
  onToggleRoomLights: () => void;
  onFocusSwitchboard: () => void;
  onResetView: () => void;
  onReconnect: () => void;
  onToggleAutoOrbit: () => void;
  onToggleSound: () => void;
  onToggleAudioChannel: (key: keyof AudioChannelConfig) => void;
  onSelectCameraPreset: (preset: CameraPreset) => void;
  onSelectEntity: (id: string | null) => void;
  onFocusEntity: (id: string) => void;
  onOpenScreen: (id: string) => void;
}

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'orbital', label: 'Room' },
  { id: 'core', label: 'Server' },
  { id: 'tactical', label: 'Overview' },
  { id: 'low-angle', label: 'Roof' },
];

export function BottomControlDock({
  controls,
  nodes,
  summary,
  selectedId,
  collapsed,
  handStatus,
  onToggleCollapse,
  onToggleHandControl,
  onToggleRoomLights,
  onFocusSwitchboard,
  onResetView,
  onReconnect,
  onToggleAutoOrbit,
  onToggleSound,
  onToggleAudioChannel,
  onSelectCameraPreset,
  onSelectEntity,
  onFocusEntity,
  onOpenScreen,
}: BottomControlDockProps) {
  const [activeTab, setActiveTab] = useState<DockTab>('view');

  const selectedNode =
    selectedId && selectedId !== 'router'
      ? nodes.find((n) => n.id === selectedId) ?? null
      : null;
  const isRouterSelected = selectedId === 'router';
  const handActive = handStatus === 'active' || handStatus === 'initializing';
  const isDisconnected = summary.connectionStatus !== 'live';

  return (
    <div
      data-hand-ui="true"
      className={`fixed bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center transition-all duration-200 ${
        handActive ? 'w-[min(640px,calc(92vw-220px))]' : 'w-[min(680px,92vw)]'
      }`}
    >
      {/* Minimal Collapse / Expand Handle */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-expanded={!collapsed}
        className="pointer-events-auto mb-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-slate-950/65 backdrop-blur-md border border-white/10 text-[10.5px] font-medium text-slate-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer whitespace-nowrap"
      >
        {collapsed ? (
          <>
            <ChevronUp className="w-3 h-3 text-sky-400" aria-hidden="true" />
            <span>Controls</span>
          </>
        ) : (
          <>
            <ChevronDown className="w-3 h-3 text-sky-400" aria-hidden="true" />
            <span>Hide</span>
          </>
        )}
      </button>

      {/* Sleek Compact Frosted-Glass Control Bar */}
      <div
        className={`w-full pointer-events-auto rounded-lg bg-slate-950/68 backdrop-blur-md border border-white/10 shadow-2xl transition-transform duration-200 ease-out overflow-hidden ${
          collapsed
            ? 'translate-y-[120%] opacity-0 pointer-events-none h-0 border-0'
            : 'translate-y-0 opacity-100'
        }`}
      >
        {/* Contextual Selected Server Bar (Only shown when a server is selected) */}
        {(selectedNode || isRouterSelected) && (
          <div className="px-3 py-1.5 bg-white/[0.04] border-b border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 text-xs">
              <span className="font-display font-semibold text-white truncate">
                {isRouterSelected
                  ? 'Swarm Main Router'
                  : `${selectedNode?.code} · ${selectedNode?.name}`}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-slate-300 truncate">
                {isRouterSelected
                  ? `Load ${summary.coreLoad}% · ${summary.requests1m}/1m · Q:${summary.totalInQueue}`
                  : selectedNode
                    ? `${selectedNode.online ? `${Math.round(selectedNode.load)}%` : 'DOWN'} · Q:${selectedNode.inQueue} · ${selectedNode.idSharePct.toFixed(1)}%`
                    : ''}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onOpenScreen(isRouterSelected ? 'router' : selectedNode!.id)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/20 border border-sky-400/45 hover:bg-sky-500/30 text-[11px] font-medium text-sky-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Maximize2 className="w-3 h-3 text-sky-300" aria-hidden="true" />
                <span>Full Screen</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectEntity(null)}
                aria-label="Clear selection"
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Clean Single-Row Header: 3 Tabs + Core Actions */}
        <div className="px-2.5 py-1.5 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1" role="tablist" aria-label="Control sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'view'}
              onClick={() => setActiveTab('view')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'view'
                  ? 'bg-white/12 text-white border border-white/20'
                  : 'text-slate-400 hover:text-slate-100 border border-transparent'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
              <span>View</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'nodes'}
              onClick={() => setActiveTab('nodes')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'nodes'
                  ? 'bg-white/12 text-white border border-white/20'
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
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'audio'
                  ? 'bg-white/12 text-white border border-white/20'
                  : 'text-slate-400 hover:text-slate-100 border border-transparent'
              }`}
            >
              <Volume2 className="w-3 h-3" aria-hidden="true" />
              <span>Audio</span>
            </button>
          </div>

          {/* Essential Quick Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleRoomLights}
              title="Toggle Room Lights (L)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap border ${
                controls.roomLightsOn
                  ? 'bg-amber-400/18 text-amber-200 border-amber-400/40 hover:bg-amber-400/25'
                  : 'bg-white/5 text-slate-400 border-white/10 hover:text-white'
              }`}
            >
              {controls.roomLightsOn ? (
                <Lightbulb className="w-3 h-3" aria-hidden="true" />
              ) : (
                <LightbulbOff className="w-3 h-3" aria-hidden="true" />
              )}
              <span>Lights</span>
            </button>

            <button
              type="button"
              onClick={onToggleHandControl}
              title="Toggle Webcam Hand Gestures"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap border ${
                handActive
                  ? 'bg-sky-500/25 text-sky-200 border-sky-400/50 hover:bg-sky-500/35'
                  : 'bg-white/5 text-slate-300 border-white/10 hover:text-white hover:border-white/25'
              }`}
            >
              <Hand className="w-3 h-3" aria-hidden="true" />
              <span>
                {handStatus === 'initializing'
                  ? 'Cam...'
                  : handStatus === 'active'
                    ? 'Hands On'
                    : 'Hands'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleSound}
              title="Toggle Room Audio"
              aria-label="Toggle room audio"
              className={`p-1.5 rounded border transition-colors cursor-pointer ${
                controls.soundEnabled
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              {controls.soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={onResetView}
              title="Reset camera position, zoom, and view (R)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-white/8 text-slate-200 border border-white/15 hover:bg-white/15 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="px-3 py-2">
          {activeTab === 'view' && (
            <div className="flex flex-col gap-2">
              {/* Compact Camera Presets + Orbit */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-0.5 rounded bg-black/40 border border-white/10">
                  {CAMERA_PRESETS.map((cam) => (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() => onSelectCameraPreset(cam.id)}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        controls.cameraPreset === cam.id
                          ? 'bg-white/15 text-white'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {cam.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={onFocusSwitchboard}
                    className="px-2.5 py-1 rounded text-[11px] font-medium text-slate-400 hover:text-amber-200 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Switchboard
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onToggleAutoOrbit}
                    className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                      controls.autoOrbit
                        ? 'bg-sky-500/15 border-sky-400/40 text-sky-200'
                        : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Orbit: {controls.autoOrbit ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenScreen('router')}
                    title="Open Main Router screen full-screen"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:border-sky-400/40 transition-colors cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3 text-sky-300" aria-hidden="true" />
                    <span>Screen</span>
                  </button>
                </div>
              </div>

              {/* Clean Single-Line Live Swarm Status Readout */}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-1.5 border-t border-white/8 text-[11px] font-mono tabular-nums text-slate-300">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                  <span>
                    <span className="text-slate-500 mr-1">REQ/1M</span>
                    <span className="text-white font-semibold">{summary.requests1m}</span>
                  </span>
                  <span>
                    <span className="text-slate-500 mr-1">TOTAL</span>
                    <span className="text-slate-200">{summary.requestsTotal.toLocaleString()}</span>
                  </span>
                  <span>
                    <span className="text-slate-500 mr-1">QUEUE</span>
                    <span className="text-amber-300 font-semibold">{summary.totalInQueue}</span>
                  </span>
                  <span>
                    <span className="text-slate-500 mr-1">LOAD</span>
                    <span
                      className={`font-semibold ${
                        summary.spikeActive || summary.coreLoad >= 82
                          ? 'text-rose-300'
                          : summary.coreLoad >= 58
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {summary.coreLoad}%
                    </span>
                  </span>
                  {summary.spikeActive && (
                    <span className="inline-flex items-center gap-1 text-rose-300 font-semibold">
                      <Zap className="w-3 h-3" aria-hidden="true" />
                      SPIKE
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {isDisconnected ? (
                    <button
                      type="button"
                      onClick={onReconnect}
                      className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" aria-hidden="true" />
                      <span>Reconnect</span>
                    </button>
                  ) : (
                    <span className="text-emerald-400/90 text-[10px]">LIVE · swarm.kouzu.in</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'nodes' && (
            <div className="max-h-36 overflow-y-auto pr-0.5">
              {nodes.length === 0 ? (
                <div className="py-5 text-center text-xs font-mono text-slate-400">
                  Syncing live Swarm instances...
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {nodes.map((node) => {
                    const isSelected = selectedId === node.id;
                    const barColor = !node.online
                      ? 'bg-slate-700'
                      : node.paused
                        ? 'bg-amber-400'
                        : node.status === 'overloaded'
                          ? 'bg-rose-500'
                          : node.status === 'elevated'
                            ? 'bg-amber-400'
                            : 'bg-emerald-400';

                    return (
                      <div
                        key={node.id}
                        className={`rounded-md px-2 py-1.5 border transition-colors flex flex-col gap-1 ${
                          isSelected
                            ? 'bg-white/10 border-sky-400/65'
                            : 'bg-black/40 border-white/10 hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => onFocusEntity(node.id)}
                            className="font-mono text-[11px] font-semibold text-slate-100 hover:text-sky-300 truncate cursor-pointer text-left"
                          >
                            {node.code}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenScreen(node.id)}
                            title={`Open ${node.code} full-screen`}
                            aria-label={`Open ${node.code} full-screen`}
                            className="p-0.5 rounded text-slate-400 hover:text-sky-300 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                          >
                            <Maximize2 className="w-3 h-3" />
                          </button>
                        </div>

                        <div className="w-full h-1 rounded-full bg-slate-900 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${barColor}`}
                            style={{ width: `${node.online ? Math.round(node.load) : 0}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[9.5px] font-mono tabular-nums">
                          <span
                            className={
                              !node.online
                                ? 'text-rose-400'
                                : node.paused
                                  ? 'text-amber-300'
                                  : 'text-emerald-300'
                            }
                          >
                            {!node.online ? 'DOWN' : node.paused ? 'PAUSE' : `${Math.round(node.load)}%`}
                          </span>
                          <span className="text-slate-400">Q:{node.inQueue}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {(
                [
                  { key: 'beeps', label: 'Buzzer', icon: Radio, activeCls: 'bg-cyan-500/18 border-cyan-400/45 text-cyan-100' },
                  { key: 'fans', label: 'Fans', icon: Fan, activeCls: 'bg-emerald-500/15 border-emerald-400/45 text-emerald-100' },
                  { key: 'pipes', label: 'Pipes', icon: Droplets, activeCls: 'bg-blue-500/15 border-blue-400/45 text-blue-100' },
                  { key: 'sfx', label: 'Switches', icon: Zap, activeCls: 'bg-amber-500/15 border-amber-400/45 text-amber-100' },
                  { key: 'music', label: 'Ambient', icon: Music, activeCls: 'bg-indigo-500/18 border-indigo-400/45 text-indigo-100' },
                ] as const
              ).map(({ key, label, icon: Icon, activeCls }) => {
                const isOn = controls.audioChannels[key] && controls.soundEnabled;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onToggleAudioChannel(key)}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded border text-left transition-colors cursor-pointer ${
                      isOn
                        ? activeCls
                        : 'bg-black/40 border-white/10 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="text-[11px] font-medium truncate">{label}</span>
                    </div>
                    <span className="font-mono text-[9.5px] opacity-80">
                      {controls.audioChannels[key] ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
