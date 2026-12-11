import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  Crosshair,
  Fan,
  Gauge,
  HardDrive,
  Layers,
  Network,
  RefreshCw,
  Server,
  Thermometer,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  RequestLogEntry,
  RouterSummary,
  ServerNodeState,
} from '../types/router';

interface FullscreenScreenModalProps {
  screenId: string;
  summary: RouterSummary;
  nodes: ServerNodeState[];
  logs: RequestLogEntry[];
  onSelectScreen: (id: string) => void;
  onFocus3D: (id: string) => void;
  onReconnect: () => void;
  onClose: () => void;
}

const MAX_SAMPLES = 36;

function buildPolylinePoints(
  values: number[],
  width: number,
  height: number,
  maxVal: number
): string {
  if (values.length === 0) return '';
  const padX = 8;
  const padY = 10;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;
  const denom = Math.max(1, MAX_SAMPLES - 1);
  return values
    .map((v, i) => {
      const clamped = Math.max(0, Math.min(maxVal, v));
      const x = padX + (i / denom) * usableW;
      const y = height - padY - (clamped / Math.max(1, maxVal)) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function buildAreaPath(
  values: number[],
  width: number,
  height: number,
  maxVal: number
): string {
  if (values.length < 2) return '';
  const padX = 8;
  const padY = 10;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;
  const denom = Math.max(1, MAX_SAMPLES - 1);
  const pts = values.map((v, i) => {
    const clamped = Math.max(0, Math.min(maxVal, v));
    const x = padX + (i / denom) * usableW;
    const y = height - padY - (clamped / Math.max(1, maxVal)) * usableH;
    return [x, y] as const;
  });
  const firstX = pts[0][0];
  const lastX = pts[pts.length - 1][0];
  const baseY = height - padY;
  const line = pts.map(([x, y]) => `L ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return `M ${firstX.toFixed(1)} ${baseY.toFixed(1)} ${line} L ${lastX.toFixed(1)} ${baseY.toFixed(1)} Z`;
}

export function FullscreenScreenModal({
  screenId,
  summary,
  nodes,
  logs,
  onSelectScreen,
  onFocus3D,
  onReconnect,
  onClose,
}: FullscreenScreenModalProps) {
  const isMain = screenId === 'router';
  const activeNode = !isMain ? nodes.find((n) => n.id === screenId) ?? null : null;

  const [primaryHist, setPrimaryHist] = useState<number[]>(() =>
    Array.from({ length: MAX_SAMPLES }, () =>
      isMain ? summary.coreLoad : activeNode ? activeNode.load : 0
    )
  );
  const [secondaryHist, setSecondaryHist] = useState<number[]>(() =>
    Array.from({ length: MAX_SAMPLES }, () =>
      isMain ? summary.requests1m : activeNode ? activeNode.inQueue : 0
    )
  );

  const prevScreenRef = useRef<string>(screenId);

  useEffect(() => {
    const currentPrimary = isMain
      ? summary.coreLoad
      : activeNode
        ? activeNode.online
          ? activeNode.load
          : 0
        : 0;
    const currentSecondary = isMain
      ? summary.requests1m
      : activeNode
        ? activeNode.online
          ? activeNode.inQueue
          : 0
        : 0;

    if (prevScreenRef.current !== screenId) {
      prevScreenRef.current = screenId;
      setPrimaryHist(Array.from({ length: MAX_SAMPLES }, () => currentPrimary));
      setSecondaryHist(Array.from({ length: MAX_SAMPLES }, () => currentSecondary));
      return;
    }

    setPrimaryHist((prev) => [...prev.slice(1), currentPrimary]);
    setSecondaryHist((prev) => [...prev.slice(1), currentSecondary]);
  }, [
    screenId,
    isMain,
    summary.coreLoad,
    summary.requests1m,
    summary.seq,
    activeNode?.load,
    activeNode?.inQueue,
    activeNode?.online,
  ]);

  // Derived physical cooling & fan RPM linked directly to real live load
  const mainTempC = (34 + summary.coreLoad * 0.42 + (summary.spikeActive ? 6 : 0)).toFixed(1);
  const mainFanRpm = Math.round(
    1850 + summary.coreLoad * 24 + (summary.spikeActive ? 620 : 0)
  );

  const nodeLoad = activeNode && activeNode.online ? activeNode.load : 0;
  const nodeTempC = activeNode
    ? activeNode.online
      ? (31 + nodeLoad * 0.45).toFixed(1)
      : '22.4'
    : '0.0';
  const nodeFanRpm = activeNode
    ? activeNode.online
      ? Math.round(1420 + nodeLoad * 28)
      : 0
    : 0;

  const filteredLogs = isMain
    ? logs.slice(0, 28)
    : logs.filter((l) => l.routes[screenId] !== undefined).slice(0, 28);

  const statusTone = isMain
    ? summary.connectionStatus === 'error'
      ? {
          label: 'DISCONNECTED',
          text: 'text-rose-300',
          border: 'border-rose-500/50',
          bg: 'bg-rose-500/15',
          stroke: '#fb7185',
        }
      : summary.spikeActive
        ? {
            label: summary.spikeReason ?? 'TRAFFIC SPIKE',
            text: 'text-rose-300',
            border: 'border-rose-500/50',
            bg: 'bg-rose-500/15',
            stroke: '#fb7185',
          }
        : summary.coreLoad > 74
          ? {
              label: 'HIGH LOAD',
              text: 'text-amber-300',
              border: 'border-amber-500/50',
              bg: 'bg-amber-500/15',
              stroke: '#fbbf24',
            }
          : summary.connectionStatus === 'live'
            ? {
                label: 'LIVE FEED',
                text: 'text-emerald-300',
                border: 'border-emerald-500/45',
                bg: 'bg-emerald-500/12',
                stroke: '#34d399',
              }
            : {
                label: 'CONNECTING',
                text: 'text-sky-300',
                border: 'border-sky-500/45',
                bg: 'bg-sky-500/12',
                stroke: '#38bdf8',
              }
    : !activeNode || !activeNode.online
      ? {
          label: activeNode ? activeNode.health.toUpperCase() : 'DOWN',
          text: 'text-rose-300',
          border: 'border-rose-500/45',
          bg: 'bg-rose-950/35',
          stroke: '#64748b',
        }
      : activeNode.paused
        ? {
            label: 'PAUSED',
            text: 'text-amber-300',
            border: 'border-amber-500/50',
            bg: 'bg-amber-500/15',
            stroke: '#fbbf24',
          }
        : activeNode.status === 'overloaded'
          ? {
              label: 'OVERLOADED',
              text: 'text-rose-300',
              border: 'border-rose-500/50',
              bg: 'bg-rose-500/15',
              stroke: '#fb7185',
            }
          : activeNode.status === 'elevated'
            ? {
                label: 'ELEVATED',
                text: 'text-amber-300',
                border: 'border-amber-500/50',
                bg: 'bg-amber-500/15',
                stroke: '#fbbf24',
              }
            : {
                label: activeNode.takesNewWork ? 'ONLINE · READY' : 'ONLINE · DRAIN',
                text: 'text-emerald-300',
                border: 'border-emerald-500/45',
                bg: 'bg-emerald-500/12',
                stroke: '#34d399',
              };

  const chartW = 640;
  const chartH = 185;
  const maxSecondarySample = Math.max(
    isMain ? 120 : 25,
    ...secondaryHist.map((v) => Math.ceil(v * 1.2))
  );

  return (
    <div
      data-hand-ui="true"
      role="dialog"
      aria-modal="true"
      aria-label={
        isMain
          ? 'Swarm Main Router Full-Screen Monitor'
          : `${activeNode?.code ?? screenId} Full-Screen Monitor`
      }
      className="fixed inset-0 z-50 bg-[#06090f]/98 text-slate-100 flex flex-col overflow-hidden"
    >
      {/* Top Industrial Monitor Bezel Header */}
      <header className="shrink-0 px-4 sm:px-6 py-3 bg-[#0a0f18] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`p-2 rounded border ${statusTone.border} ${statusTone.bg}`}>
            <Server className={`w-4 h-4 ${statusTone.text}`} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="font-display text-base sm:text-lg font-semibold tracking-wide text-white truncate">
                {isMain
                  ? 'SWARM CORE ROUTER · LIVE TELEMETRY CONSOLE'
                  : `${activeNode?.code ?? ''} · ${activeNode?.name ?? 'INSTANCE RACK'} CONSOLE`}
              </h2>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold border ${statusTone.border} ${statusTone.bg} ${statusTone.text}`}
              >
                {statusTone.label}
              </span>
            </div>
            <p className="text-xs font-mono text-slate-400 truncate mt-0.5">
              {isMain
                ? `${summary.endpointUrl} · SEQ #${summary.seq.toLocaleString()} · ${summary.onlineNodes}/${summary.totalNodes} Online · ${summary.activeAgents} Fiber Trunks`
                : activeNode
                  ? `ID: ${activeNode.id} · Health: ${activeNode.health.toUpperCase()} · Accepts Work: ${activeNode.takesNewWork ? 'YES' : 'NO'} · Paused: ${activeNode.paused ? 'YES' : 'NO'} · ${activeNode.permanent ? 'Permanent' : 'Dynamic'}`
                  : 'Instance offline or no longer in cluster'}
            </p>
          </div>
        </div>

        {/* Right Header Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onReconnect}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 border border-slate-700 hover:border-emerald-400/60 text-xs font-medium text-slate-200 hover:text-white transition-colors cursor-pointer"
          >
            {summary.connectionStatus === 'live' ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            )}
            <span>Reconnect WS</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onFocus3D(screenId);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 border border-slate-700 hover:border-sky-400/60 text-xs font-medium text-slate-200 hover:text-white transition-colors cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>Focus in 3D</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close full-screen monitor"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
            <span>Exit Screen</span>
            <span className="font-mono text-[10px] text-slate-400">(ESC)</span>
          </button>
        </div>
      </header>

      {/* Quick Server Monitor Switcher Bar */}
      <nav
        aria-label="Switch active server screen"
        className="shrink-0 px-4 sm:px-6 py-2 bg-[#080c14] border-b border-slate-800/90 flex items-center gap-1.5 overflow-x-auto"
      >
        <button
          type="button"
          onClick={() => onSelectScreen('router')}
          className={`px-2.5 py-1 rounded text-xs font-mono font-semibold whitespace-nowrap transition-colors cursor-pointer border ${
            isMain
              ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
              : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
          }`}
        >
          SWARM MAIN ({summary.coreLoad}%)
        </button>
        {nodes.map((node) => {
          const isCurrent = screenId === node.id;
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => onSelectScreen(node.id)}
              className={`px-2.5 py-1 rounded text-xs font-mono whitespace-nowrap transition-colors cursor-pointer border ${
                isCurrent
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-200 font-semibold'
                  : !node.online
                    ? 'bg-slate-950 border-slate-800/70 text-slate-500 hover:text-slate-300'
                    : node.paused
                      ? 'bg-amber-950/30 border-amber-500/35 text-amber-200 hover:border-amber-400/60'
                      : node.status === 'overloaded'
                        ? 'bg-rose-950/35 border-rose-500/35 text-rose-300 hover:border-rose-400/60'
                        : node.status === 'elevated'
                          ? 'bg-amber-950/30 border-amber-500/35 text-amber-200 hover:border-amber-400/60'
                          : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-600'
              }`}
            >
              {node.code} · {node.online ? `Q:${node.inQueue}` : 'DOWN'}
            </button>
          );
        })}
      </nav>

      {/* Main Scrollable Telemetry Workspace */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-7xl mx-auto flex flex-col gap-5">
          {isMain ? (
            <>
              {/* Main Server 5 Live Swarm KPI Cards */}
              <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Requests / 1m</span>
                    <Network className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  </div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-white">
                    {summary.requests1m.toLocaleString()}
                    <span className="text-xs font-normal text-slate-400 ml-1">/min</span>
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    Live Rate: {summary.liveRps.toFixed(1)} req/s
                  </div>
                </div>

                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Total Requests</span>
                    <RefreshCw className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                  </div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-white">
                    {summary.requestsTotal.toLocaleString()}
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    Sequence #{summary.seq.toLocaleString()}
                  </div>
                </div>

                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Cluster Load</span>
                    <Cpu className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                  </div>
                  <div className={`font-mono text-2xl font-bold tabular-nums ${statusTone.text}`}>
                    {summary.coreLoad}%
                  </div>
                  <div className="mt-2 h-1.5 rounded bg-slate-900 overflow-hidden">
                    <div
                      className="h-full transition-all duration-200"
                      style={{
                        width: `${Math.min(100, summary.coreLoad)}%`,
                        backgroundColor: statusTone.stroke,
                      }}
                    />
                  </div>
                </div>

                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Total In Queue</span>
                    <Layers className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  </div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-amber-300">
                    {summary.totalInQueue.toLocaleString()}
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    Work Units / 1m: {summary.workItems1m.toLocaleString()}
                  </div>
                </div>

                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Instances &amp; Turbine</span>
                    <Fan className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                  </div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-white">
                    {summary.onlineNodes}/{summary.totalNodes}
                    <span className="text-xs font-normal text-slate-400 ml-1">UP</span>
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    Ready: {summary.takingWorkNodes} · {mainTempC}°C · {mainFanRpm} RPM
                  </div>
                </div>
              </section>

              {/* Live Oscilloscope + Dynamic Real Swarm Instances Matrix */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-6 rounded-lg bg-[#0b1019] border border-slate-800 p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4 text-sky-400" aria-hidden="true" />
                      <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-200">
                        Live Cluster Load &amp; Requests/1m Waveform
                      </h3>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-mono">
                      <span className={statusTone.text}>■ Load %</span>
                      <span className="text-amber-300">■ Req/1m</span>
                    </div>
                  </div>
                  <div className="w-full rounded bg-[#05080d] border border-slate-800/90 p-2">
                    <svg
                      viewBox={`0 0 ${chartW} ${chartH}`}
                      className="w-full h-48 block"
                      preserveAspectRatio="none"
                    >
                      {[0.25, 0.5, 0.75].map((r) => (
                        <line
                          key={r}
                          x1={8}
                          x2={chartW - 8}
                          y1={10 + r * (chartH - 20)}
                          y2={10 + r * (chartH - 20)}
                          stroke="#1e293b"
                          strokeWidth="1"
                          strokeDasharray="4 4"
                        />
                      ))}
                      <path
                        d={buildAreaPath(primaryHist, chartW, chartH, 100)}
                        fill={statusTone.stroke}
                        fillOpacity="0.14"
                      />
                      <polyline
                        fill="none"
                        stroke={statusTone.stroke}
                        strokeWidth="2.4"
                        points={buildPolylinePoints(primaryHist, chartW, chartH, 100)}
                      />
                      <polyline
                        fill="none"
                        stroke="#fbbf24"
                        strokeWidth="1.8"
                        strokeDasharray="5 3"
                        points={buildPolylinePoints(
                          secondaryHist,
                          chartW,
                          chartH,
                          maxSecondarySample
                        )}
                      />
                    </svg>
                  </div>
                </div>

                {/* Live Swarm Instances Matrix */}
                <div className="lg:col-span-6 rounded-lg bg-[#0b1019] border border-slate-800 p-4 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-200">
                      Live Swarm Instances (Click to Inspect Screen)
                    </h3>
                    <span className="font-mono text-[11px] text-slate-400">
                      {summary.onlineNodes}/{summary.totalNodes} ONLINE · {summary.takingWorkNodes} TAKING WORK
                    </span>
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto pr-1">
                    {nodes.length === 0 ? (
                      <div className="py-8 text-center text-xs font-mono text-slate-500">
                        Waiting for live cluster snapshot from {summary.endpointUrl}...
                      </div>
                    ) : (
                      nodes.map((node) => (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => onSelectScreen(node.id)}
                          className="w-full px-3 py-1.5 rounded bg-[#070b12] border border-slate-800 hover:border-sky-400/50 transition-colors flex items-center justify-between gap-2 text-left cursor-pointer"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-100 w-16 shrink-0">
                              {node.code}
                            </span>
                            <span className="text-xs text-slate-400 truncate">
                              {node.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums">
                            <div className="w-16 h-1.5 rounded bg-slate-900 overflow-hidden hidden sm:block">
                              <div
                                className={`h-full ${
                                  !node.online
                                    ? 'bg-slate-700'
                                    : node.paused
                                      ? 'bg-amber-400'
                                      : node.status === 'overloaded'
                                        ? 'bg-rose-500'
                                        : node.status === 'elevated'
                                          ? 'bg-amber-400'
                                          : 'bg-emerald-400'
                                }`}
                                style={{ width: `${node.online ? Math.round(node.load) : 0}%` }}
                              />
                            </div>
                            <span className="text-amber-300 w-10 text-right">
                              Q:{node.inQueue}
                            </span>
                            <span className="text-sky-300 w-12 text-right">
                              {node.idSharePct.toFixed(1)}%
                            </span>
                            <span
                              className={`w-12 text-right font-semibold ${
                                !node.online
                                  ? 'text-rose-400'
                                  : node.paused
                                    ? 'text-amber-300'
                                    : 'text-emerald-300'
                              }`}
                            >
                              {!node.online ? 'DOWN' : node.paused ? 'PAUSE' : `${Math.round(node.load)}%`}
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </section>
            </>
          ) : activeNode ? (
            <>
              {/* Node Rack 4 Real Swarm KPI Cards */}
              <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>In Queue</span>
                    <Layers className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  </div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-amber-300">
                    {activeNode.inQueue}
                    <span className="text-xs font-normal text-slate-400 ml-1">items</span>
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    Computed Load: {activeNode.online ? `${Math.round(activeNode.load)}%` : '0%'}
                  </div>
                </div>

                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>ID Share %</span>
                    <Gauge className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                  </div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-sky-300">
                    {activeNode.idSharePct.toFixed(1)}%
                  </div>
                  <div className="mt-2 h-1.5 rounded bg-slate-900 overflow-hidden">
                    <div
                      className="h-full bg-sky-400 transition-all duration-200"
                      style={{ width: `${Math.min(100, activeNode.idSharePct)}%` }}
                    />
                  </div>
                </div>

                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Work Units / 1m</span>
                    <Network className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  </div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-white">
                    {activeNode.workItems1m.toLocaleString()}
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    Session Handled: {activeNode.totalHandled.toLocaleString()} · Err: {activeNode.errorCount}
                  </div>
                </div>

                <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Thermal &amp; RGB Fans</span>
                    <Thermometer className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  </div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-white">
                    {nodeTempC}°C
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    3× Fans: {nodeFanRpm.toLocaleString()} RPM
                  </div>
                </div>
              </section>

              {/* Node Live Oscilloscope + Live Instance Spec Table */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-8 rounded-lg bg-[#0b1019] border border-slate-800 p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4 text-sky-400" aria-hidden="true" />
                      <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-200">
                        {activeNode.code} Real-Time Load &amp; Queue Depth Oscilloscope
                      </h3>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-mono">
                      <span className={statusTone.text}>■ Load %</span>
                      <span className="text-amber-300">■ In Queue</span>
                    </div>
                  </div>
                  <div className="w-full rounded bg-[#05080d] border border-slate-800/90 p-2">
                    <svg
                      viewBox={`0 0 ${chartW} ${chartH}`}
                      className="w-full h-44 block"
                      preserveAspectRatio="none"
                    >
                      {[0.25, 0.5, 0.75].map((r) => (
                        <line
                          key={r}
                          x1={8}
                          x2={chartW - 8}
                          y1={10 + r * (chartH - 20)}
                          y2={10 + r * (chartH - 20)}
                          stroke="#1e293b"
                          strokeWidth="1"
                          strokeDasharray="4 4"
                        />
                      ))}
                      <path
                        d={buildAreaPath(primaryHist, chartW, chartH, 100)}
                        fill={statusTone.stroke}
                        fillOpacity="0.16"
                      />
                      <polyline
                        fill="none"
                        stroke={statusTone.stroke}
                        strokeWidth="2.4"
                        points={buildPolylinePoints(primaryHist, chartW, chartH, 100)}
                      />
                      <polyline
                        fill="none"
                        stroke="#fbbf24"
                        strokeWidth="1.8"
                        strokeDasharray="5 3"
                        points={buildPolylinePoints(
                          secondaryHist,
                          chartW,
                          chartH,
                          maxSecondarySample
                        )}
                      />
                    </svg>
                  </div>
                </div>

                {/* Live Swarm Instance State */}
                <div className="lg:col-span-4 rounded-lg bg-[#0b1019] border border-slate-800 p-4 flex flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-slate-400" aria-hidden="true" />
                    <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-200">
                      Live Swarm Instance Status
                    </h3>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs font-mono mb-1">
                      <span className="text-slate-400">Computed Rack Load</span>
                      <span className="text-slate-200 tabular-nums">
                        {activeNode.online ? Math.round(activeNode.load) : 0}%
                      </span>
                    </div>
                    <div className="h-2 rounded bg-slate-900 overflow-hidden">
                      <div
                        className="h-full transition-all duration-200"
                        style={{
                          width: `${activeNode.online ? Math.round(activeNode.load) : 0}%`,
                          backgroundColor: statusTone.stroke,
                        }}
                      />
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 gap-y-2 gap-x-3 text-xs font-mono pt-2 border-t border-slate-800">
                    <dt className="text-slate-500">Instance URL</dt>
                    <dd className="text-slate-200 text-right">{activeNode.id}</dd>
                    <dt className="text-slate-500">Health</dt>
                    <dd
                      className={`text-right font-semibold ${
                        activeNode.online ? 'text-emerald-300' : 'text-rose-400'
                      }`}
                    >
                      {activeNode.health.toUpperCase()}
                    </dd>
                    <dt className="text-slate-500">Takes New Work</dt>
                    <dd className="text-slate-200 text-right">
                      {activeNode.takesNewWork ? 'YES' : 'NO'}
                    </dd>
                    <dt className="text-slate-500">Paused</dt>
                    <dd className="text-slate-200 text-right">
                      {activeNode.paused ? 'YES' : 'NO'}
                    </dd>
                    <dt className="text-slate-500">Permanent</dt>
                    <dd className="text-slate-200 text-right">
                      {activeNode.permanent ? 'YES' : 'NO'}
                    </dd>
                  </dl>
                </div>
              </section>
            </>
          ) : (
            <div className="rounded-lg bg-[#0b1019] border border-slate-800 p-8 text-center font-mono text-sm text-slate-400">
              Instance <span className="text-white">{screenId}</span> is currently not present in the live Swarm snapshot.
            </div>
          )}

          {/* Real Live Swarm Routing Event Stream */}
          <section className="rounded-lg bg-[#0b1019] border border-slate-800 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-200">
                {isMain
                  ? 'Live Swarm Routed Events (All Instances)'
                  : `Live Swarm Events Routed to ${activeNode?.code ?? screenId}`}
              </h3>
              <span className="font-mono text-[11px] text-slate-400">
                Showing {filteredLogs.length} real events
              </span>
            </div>
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-left border-collapse font-mono text-xs tabular-nums">
                <thead className="sticky top-0 bg-[#080c13] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2 px-4 font-medium">Seq</th>
                    <th className="py-2 px-4 font-medium">Time</th>
                    <th className="py-2 px-4 font-medium">Type</th>
                    <th className="py-2 px-4 font-medium">Routed Instances</th>
                    <th className="py-2 px-4 font-medium text-right">
                      {isMain ? 'Units' : 'Node Units'}
                    </th>
                    <th className="py-2 px-4 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500 font-sans">
                        Waiting for live Swarm routing events...
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((log) => {
                      const routeEntries = Object.entries(log.routes);
                      const unitValue =
                        !isMain && activeNode
                          ? log.routes[activeNode.id] ?? 0
                          : log.totalUnits;
                      return (
                        <tr key={log.id} className="hover:bg-slate-900/60">
                          <td className="py-1.5 px-4 text-slate-400 whitespace-nowrap">
                            #{log.seq}
                          </td>
                          <td className="py-1.5 px-4 text-slate-500 whitespace-nowrap">
                            {log.timestamp}
                          </td>
                          <td className="py-1.5 px-4 whitespace-nowrap">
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
                          <td className="py-1.5 px-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {routeEntries.length === 0 ? (
                                <span className="text-slate-500">unrouted</span>
                              ) : (
                                routeEntries.map(([nodeId, count]) => (
                                  <button
                                    key={nodeId}
                                    type="button"
                                    onClick={() => onSelectScreen(nodeId)}
                                    className={`px-1.5 py-0.5 rounded text-[11px] border transition-colors cursor-pointer ${
                                      nodeId === screenId
                                        ? 'bg-sky-500/25 border-sky-400/60 text-sky-100'
                                        : 'bg-slate-900 border-slate-700 text-sky-300 hover:border-sky-400/50'
                                    }`}
                                  >
                                    {nodeId.toUpperCase()} ×{count}
                                  </button>
                                ))
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-4 text-right text-slate-200 whitespace-nowrap">
                            +{unitValue}
                          </td>
                          <td
                            className={`py-1.5 px-4 text-right font-semibold whitespace-nowrap ${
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
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
