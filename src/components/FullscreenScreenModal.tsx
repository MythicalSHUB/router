import { useRef, useState } from 'react';
import {
  RequestLogEntry,
  RouterSummary,
  ServerNodeState,
} from '../types/router';
import { cn } from '../lib/utils';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import { AnimatedCounter } from './ui/animated-counter';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import {
  Dialog,
  DialogClose,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from './ui/dialog';
import {
  ActivityFill,
  AlertFill,
  CloseFill,
  CpuFill,
  CrosshairFill,
  LayersFill,
  NetworkFill,
  ServerFill,
  ThermometerFill,
  WifiOffFill,
  WifiOnFill,
} from './ui/filled-icons';
import { Kbd } from './ui/kbd';
import { LiveWaveformChart } from './ui/live-waveform-chart';
import { Progress } from './ui/progress';
import { ScrollArea } from './ui/scroll-area';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui/table';
import { Tabs, TabsList, TabsPanel, TabsTab } from './ui/tabs';
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip';

interface FullscreenScreenModalProps {
  screenId: string | null;
  summary: RouterSummary;
  nodes: ServerNodeState[];
  logs: RequestLogEntry[];
  onSelectScreen: (id: string) => void;
  onFocus3D: (id: string) => void;
  onReconnect: () => void;
  onClose: () => void;
}

type ConsoleTab = 'overview' | 'events';
type TonalMood = 'healthy' | 'elevated' | 'critical' | 'syncing';

interface TonalTheme {
  badgeClass: string;
  canvasBg: string;
  headerBg: string;
  switcherBg: string;
  cardBg: string;
  elevatedBg: string;
  itemBg: string;
  accentCardBg: string;
  accentText: string;
  iconAccent: string;
  activeBtn: string;
  chartBg: string;
  stroke: string;
  secondaryStroke: string;
  barTrack: string;
  barFill: string;
}

const TONAL_THEMES: Record<TonalMood, TonalTheme> = {
  healthy: {
    badgeClass: 'bg-emerald-400/90 text-slate-950',
    canvasBg: 'bg-[#12151c]',
    headerBg: 'bg-[#181c26]',
    switcherBg: 'bg-[#151922]',
    cardBg: 'bg-[#1b202b]',
    elevatedBg: 'bg-[#232938]',
    itemBg: 'bg-[#222836] hover:bg-[#2a3142]',
    accentCardBg: 'bg-[#1b2638]',
    accentText: 'text-sky-300',
    iconAccent: 'bg-sky-400/18 text-sky-300',
    activeBtn: 'bg-sky-400 text-slate-950 hover:bg-sky-300',
    chartBg: 'bg-[#141821]',
    stroke: '#38bdf8',
    secondaryStroke: '#fbbf24',
    barTrack: 'bg-black/30',
    barFill: 'bg-sky-400',
  },
  elevated: {
    badgeClass: 'bg-amber-400 text-slate-950',
    canvasBg: 'bg-[#151412]',
    headerBg: 'bg-[#1d1b18]',
    switcherBg: 'bg-[#191714]',
    cardBg: 'bg-[#201e1a]',
    elevatedBg: 'bg-[#2a2621]',
    itemBg: 'bg-[#292520] hover:bg-[#332e27]',
    accentCardBg: 'bg-[#2b2419]',
    accentText: 'text-amber-300',
    iconAccent: 'bg-amber-400/18 text-amber-300',
    activeBtn: 'bg-amber-400 text-slate-950 hover:bg-amber-300',
    chartBg: 'bg-[#171512]',
    stroke: '#fbbf24',
    secondaryStroke: '#38bdf8',
    barTrack: 'bg-black/30',
    barFill: 'bg-amber-400',
  },
  critical: {
    badgeClass: 'bg-rose-500 text-white',
    canvasBg: 'bg-[#161215]',
    headerBg: 'bg-[#1f191d]',
    switcherBg: 'bg-[#1a1519]',
    cardBg: 'bg-[#221c20]',
    elevatedBg: 'bg-[#2d242a]',
    itemBg: 'bg-[#2b2228] hover:bg-[#362b32]',
    accentCardBg: 'bg-[#301c23]',
    accentText: 'text-rose-300',
    iconAccent: 'bg-rose-500/20 text-rose-300',
    activeBtn: 'bg-rose-500 text-white hover:bg-rose-400',
    chartBg: 'bg-[#181316]',
    stroke: '#fb7185',
    secondaryStroke: '#fbbf24',
    barTrack: 'bg-black/30',
    barFill: 'bg-rose-400',
  },
  syncing: {
    badgeClass: 'bg-sky-400 text-slate-950',
    canvasBg: 'bg-[#12151c]',
    headerBg: 'bg-[#181c26]',
    switcherBg: 'bg-[#151922]',
    cardBg: 'bg-[#1b202b]',
    elevatedBg: 'bg-[#232938]',
    itemBg: 'bg-[#222836] hover:bg-[#2a3142]',
    accentCardBg: 'bg-[#1b2638]',
    accentText: 'text-sky-300',
    iconAccent: 'bg-sky-400/18 text-sky-300',
    activeBtn: 'bg-sky-400 text-slate-950 hover:bg-sky-300',
    chartBg: 'bg-[#141821]',
    stroke: '#38bdf8',
    secondaryStroke: '#fbbf24',
    barTrack: 'bg-black/30',
    barFill: 'bg-sky-400',
  },
};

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
  const open = Boolean(screenId);
  const lastScreenIdRef = useRef<string>('router');
  if (screenId) {
    lastScreenIdRef.current = screenId;
  }
  const activeScreenId = screenId ?? lastScreenIdRef.current;
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('overview');

  const isMain = activeScreenId === 'router';
  const activeNode = !isMain
    ? nodes.find((n) => n.id === activeScreenId) ?? null
    : null;

  const nodeLoad = activeNode && activeNode.online ? Math.round(activeNode.load) : 0;
  const nodeTempNum = activeNode
    ? activeNode.online
      ? 31 + nodeLoad * 0.45
      : 22.4
    : 0;
  const nodeFanRpm = activeNode
    ? activeNode.online
      ? Math.round(1420 + nodeLoad * 28)
      : 0
    : 0;

  const filteredLogs = isMain
    ? logs.slice(0, 24)
    : logs.filter((l) => l.routes[activeScreenId] !== undefined).slice(0, 24);

  const mood: TonalMood = isMain
    ? summary.connectionStatus === 'error' || summary.spikeActive
      ? 'critical'
      : summary.coreLoad > 74
        ? 'elevated'
        : summary.connectionStatus === 'live'
          ? 'healthy'
          : 'syncing'
    : !activeNode || !activeNode.online || activeNode.status === 'overloaded'
      ? 'critical'
      : activeNode.paused || activeNode.status === 'elevated'
        ? 'elevated'
        : 'healthy';

  const statusLabel = isMain
    ? summary.connectionStatus === 'error'
      ? 'OFFLINE'
      : summary.spikeActive
        ? 'SPIKE'
        : summary.coreLoad > 74
          ? 'HIGH LOAD'
          : summary.connectionStatus === 'live'
            ? 'LIVE'
            : 'SYNCING'
    : !activeNode || !activeNode.online
      ? 'DOWN'
      : activeNode.paused
        ? 'PAUSED'
        : activeNode.status === 'overloaded'
          ? 'OVERLOADED'
          : activeNode.status === 'elevated'
            ? 'ELEVATED'
            : 'ONLINE';

  const theme = TONAL_THEMES[mood];

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogPopup
        fullscreen
        data-hand-ui="true"
        className={cn(
          'border-0 backdrop-blur-none transition-colors duration-300',
          theme.canvasBg
        )}
        aria-label={
          isMain
            ? 'Swarm Main Router Console'
            : `${activeNode?.code ?? activeScreenId} Console`
        }
      >
        {/* Full-Width Borderless Header */}
        <DialogHeader
          className={cn(
            'border-0 px-4 py-3 backdrop-blur-none transition-colors duration-300 sm:px-6',
            theme.headerBg
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className={cn('rounded-lg p-2 transition-colors', theme.iconAccent)}>
              <ServerFill className="size-4" />
            </div>
            <div className="flex min-w-0 items-center gap-2.5">
              <DialogTitle className="truncate text-base font-semibold tracking-tight text-white sm:text-lg">
                {isMain
                  ? 'Swarm Core Router'
                  : `${activeNode?.code ?? activeScreenId} · ${activeNode?.name ?? 'Node'}`}
              </DialogTitle>
              <Badge
                className={cn(
                  'rounded-md border-0 px-2 font-mono text-[11px] font-semibold',
                  theme.badgeClass
                )}
              >
                {statusLabel}
              </Badge>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="secondary"
                    size="icon-sm"
                    onClick={onReconnect}
                    aria-label="Reconnect live feed"
                    className={cn(
                      'border-0',
                      summary.connectionStatus === 'live'
                        ? theme.elevatedBg
                        : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                    )}
                  />
                }
              >
                {summary.connectionStatus === 'live' ? (
                  <WifiOnFill className="size-3.5 text-emerald-400" />
                ) : (
                  <WifiOffFill className="size-3.5" />
                )}
              </TooltipTrigger>
              <TooltipPopup side="bottom">
                <span>
                  {summary.connectionStatus === 'live'
                    ? 'Connected · Click to reconnect'
                    : 'Disconnected · Click to reconnect'}
                </span>
              </TooltipPopup>
            </Tooltip>

            <Button
              size="sm"
              onClick={() => {
                onFocus3D(activeScreenId);
                onClose();
              }}
              className={cn('border-0 font-semibold', theme.activeBtn)}
            >
              <CrosshairFill className="size-3.5" />
              <span>Focus 3D</span>
            </Button>

            <DialogClose
              render={
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label="Close full-screen monitor"
                  className={cn('border-0 text-white/90 hover:text-white', theme.elevatedBg)}
                />
              }
            >
              <CloseFill className="size-3.5" />
              <span>Close</span>
              <Kbd>ESC</Kbd>
            </DialogClose>
          </div>
        </DialogHeader>

        {/* Full-Width Combined Server Switcher & View Tabs Toolbar */}
        <Tabs
          value={consoleTab}
          onValueChange={(next) => {
            if (next === 'overview' || next === 'events') {
              setConsoleTab(next);
            }
          }}
          className="min-h-0 flex-1"
        >
          <div
            className={cn(
              'flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2 transition-colors duration-300 sm:px-6',
              theme.switcherBg
            )}
          >
            <nav aria-label="Switch active server" className="min-w-0 flex-1">
              <ScrollArea orientation="horizontal">
                <div className="flex items-center gap-1.5 py-0.5">
                  <Button
                    size="xs"
                    onClick={() => onSelectScreen('router')}
                    className={cn(
                      'border-0 font-mono text-[11px] tabular-nums',
                      isMain
                        ? 'bg-white text-slate-950 hover:bg-white/90'
                        : cn(theme.elevatedBg, 'text-white/75 hover:text-white')
                    )}
                  >
                    Core Router
                  </Button>
                  {nodes.map((node) => {
                    const isCurrent = activeScreenId === node.id;
                    return (
                      <Button
                        key={node.id}
                        size="xs"
                        onClick={() => onSelectScreen(node.id)}
                        className={cn(
                          'border-0 font-mono text-[11px] tabular-nums',
                          isCurrent
                            ? 'bg-white text-slate-950 hover:bg-white/90'
                            : !node.online
                              ? 'bg-white/[0.04] text-white/40 hover:bg-white/10 hover:text-white/75'
                              : cn(theme.elevatedBg, 'text-white/80 hover:text-white')
                        )}
                      >
                        {node.code}
                      </Button>
                    );
                  })}
                </div>
              </ScrollArea>
            </nav>

            <TabsList aria-label="Console view" className={cn('shrink-0 p-1', theme.cardBg)}>
              <TabsTab value="overview" className="h-7 px-3 text-xs">
                <ActivityFill className="size-3.5" />
                <span>Overview</span>
              </TabsTab>
              <TabsTab value="events" className="h-7 px-3 text-xs">
                <LayersFill className="size-3.5" />
                <span className="tabular-nums">
                  Activity Log ({filteredLogs.length})
                </span>
              </TabsTab>
            </TabsList>
          </div>

          {/* Full-Bleed Full-Height Workspace Body */}
          <DialogPanel className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-6 lg:overflow-hidden">
            {!isMain && !activeNode ? (
              <Alert
                variant="warning"
                className="rounded-xl border-0 bg-[#2b2419] p-4 text-amber-200"
              >
                <AlertFill />
                <div>
                  <AlertTitle className="font-semibold text-white">Node Offline</AlertTitle>
                  <AlertDescription className="font-mono text-amber-200/85">
                    {activeScreenId} is not active in the current cluster snapshot.
                  </AlertDescription>
                </div>
              </Alert>
            ) : (
              <>
                {/* 4 Full-Width Balanced KPI Cards */}
                <section className="grid shrink-0 grid-cols-2 gap-3.5 lg:grid-cols-4">
                  <div
                    className={cn(
                      'flex flex-col justify-between gap-2 rounded-2xl px-4 py-3.5 transition-colors duration-300',
                      theme.accentCardBg
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className={cn('text-xs font-medium', theme.accentText)}>
                        {isMain ? 'Cluster Load' : 'Node Load'}
                      </span>
                      <span className={cn('rounded-lg p-1.5', theme.iconAccent)}>
                        <CpuFill className="size-3.5" />
                      </span>
                    </div>
                    <div className="font-mono text-3xl font-bold tracking-tight tabular-nums text-white">
                      <AnimatedCounter
                        value={isMain ? summary.coreLoad : nodeLoad}
                        suffix="%"
                      />
                    </div>
                    <Progress
                      value={isMain ? Math.min(100, summary.coreLoad) : nodeLoad}
                      aria-label="Load percentage"
                      trackClassName={cn('h-1.5', theme.barTrack)}
                      indicatorClassName={theme.barFill}
                    />
                  </div>

                  <div
                    className={cn(
                      'flex flex-col justify-between gap-1.5 rounded-2xl px-4 py-3.5 transition-colors duration-300',
                      theme.cardBg
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-white/65">
                        {isMain ? 'Traffic / min' : 'Active Queue'}
                      </span>
                      <span className="rounded-lg bg-emerald-400/15 p-1.5 text-emerald-300">
                        {isMain ? (
                          <NetworkFill className="size-3.5" />
                        ) : (
                          <LayersFill className="size-3.5" />
                        )}
                      </span>
                    </div>
                    <div className="font-mono text-3xl font-bold tracking-tight tabular-nums text-white">
                      <AnimatedCounter
                        value={isMain ? summary.requests1m : activeNode!.inQueue}
                      />
                    </div>
                    <div className="font-mono text-xs tabular-nums text-white/55">
                      {isMain ? (
                        <AnimatedCounter value={summary.liveRps} decimals={1} suffix=" req/s live" />
                      ) : (
                        <AnimatedCounter
                          value={activeNode!.workItems1m}
                          suffix=" work units / 1m"
                        />
                      )}
                    </div>
                  </div>

                  <div
                    className={cn(
                      'flex flex-col justify-between gap-1.5 rounded-2xl px-4 py-3.5 transition-colors duration-300',
                      theme.cardBg
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-white/65">
                        {isMain ? 'Active Nodes' : 'Temperature'}
                      </span>
                      <span className="rounded-lg bg-amber-400/15 p-1.5 text-amber-300">
                        {isMain ? (
                          <ServerFill className="size-3.5" />
                        ) : (
                          <ThermometerFill className="size-3.5" />
                        )}
                      </span>
                    </div>
                    <div className="font-mono text-3xl font-bold tracking-tight tabular-nums text-white">
                      {isMain ? (
                        <>
                          <AnimatedCounter value={summary.onlineNodes} />
                          <span className="text-white/40">/</span>
                          <AnimatedCounter value={summary.totalNodes} />
                        </>
                      ) : (
                        <AnimatedCounter value={nodeTempNum} decimals={1} suffix="°C" />
                      )}
                    </div>
                    <div className="font-mono text-xs tabular-nums text-white/55">
                      {isMain ? (
                        <AnimatedCounter value={summary.takingWorkNodes} suffix=" accepting work" />
                      ) : (
                        <AnimatedCounter value={nodeFanRpm} suffix=" RPM fan speed" />
                      )}
                    </div>
                  </div>

                  <div
                    className={cn(
                      'flex flex-col justify-between gap-1.5 rounded-2xl px-4 py-3.5 transition-colors duration-300',
                      theme.cardBg
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-white/65">
                        {isMain ? 'Queue Depth' : 'Traffic Share'}
                      </span>
                      <span className="rounded-lg bg-sky-400/15 p-1.5 text-sky-300">
                        <ActivityFill className="size-3.5" />
                      </span>
                    </div>
                    <div className="font-mono text-3xl font-bold tracking-tight tabular-nums text-white">
                      {isMain ? (
                        <AnimatedCounter value={summary.totalInQueue} />
                      ) : (
                        <AnimatedCounter
                          value={activeNode!.idSharePct}
                          decimals={1}
                          suffix="%"
                        />
                      )}
                    </div>
                    <div className="font-mono text-xs tabular-nums text-white/55">
                      {isMain ? (
                        <AnimatedCounter value={summary.requestsTotal} suffix=" total routed" />
                      ) : (
                        <AnimatedCounter value={activeNode!.totalHandled} suffix=" total handled" />
                      )}
                    </div>
                  </div>
                </section>

                {/* Tab 1: Full-Height Overview Bento */}
                <TabsPanel
                  value="overview"
                  className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12"
                >
                  <div
                    className={cn(
                      'flex min-h-[300px] flex-col gap-3 rounded-2xl p-4 transition-colors duration-300 lg:col-span-8 lg:min-h-0 xl:col-span-9',
                      theme.cardBg
                    )}
                  >
                    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white/85">
                        Real-Time Load &amp; {isMain ? 'Throughput' : 'Queue Depth'}
                      </span>
                      <div className="flex items-center gap-3.5 font-mono text-[11px] text-white/60">
                        <span className={theme.accentText}>■ Load %</span>
                        <span className="text-amber-300">
                          ■ {isMain ? 'Req/1m' : 'Queue'}
                        </span>
                        <span className="text-white/40">60fps</span>
                      </div>
                    </div>
                    <LiveWaveformChart
                      streamKey={activeScreenId}
                      primaryValue={isMain ? summary.coreLoad : nodeLoad}
                      primaryMax={100}
                      primaryColor={theme.stroke}
                      primaryLabel="Load %"
                      secondaryValue={
                        isMain
                          ? summary.requests1m
                          : activeNode && activeNode.online
                            ? activeNode.inQueue
                            : 0
                      }
                      secondaryMinMax={isMain ? 120 : 25}
                      secondaryColor={theme.secondaryStroke}
                      secondaryLabel={isMain ? 'Req/1m' : 'Queue'}
                      className={cn('h-full min-h-[240px] flex-1 rounded-xl', theme.chartBg)}
                    />
                  </div>

                  <div
                    className={cn(
                      'flex min-h-[280px] flex-col gap-3 rounded-2xl p-4 transition-colors duration-300 lg:col-span-4 lg:min-h-0 xl:col-span-3',
                      theme.cardBg
                    )}
                  >
                    {isMain ? (
                      <>
                        <div className="flex shrink-0 items-center justify-between">
                          <span className="text-xs font-semibold text-white/85">Cluster Nodes</span>
                          <span className="font-mono text-[11px] tabular-nums text-white/50">
                            <AnimatedCounter value={summary.onlineNodes} />/
                            <AnimatedCounter value={summary.totalNodes} /> up
                          </span>
                        </div>
                        <ScrollArea className="min-h-0 flex-1">
                          <div className="flex flex-col gap-1.5 pr-1">
                            {nodes.length === 0 ? (
                              <div className="py-8 text-center font-mono text-xs text-white/50">
                                Syncing nodes...
                              </div>
                            ) : (
                              nodes.map((node) => {
                                const pct = node.online ? Math.round(node.load) : 0;
                                const barCls = !node.online
                                  ? 'bg-white/25'
                                  : node.paused || node.status === 'elevated'
                                    ? 'bg-amber-400'
                                    : node.status === 'overloaded'
                                      ? 'bg-rose-400'
                                      : 'bg-emerald-400';

                                return (
                                  <button
                                    key={node.id}
                                    type="button"
                                    onClick={() => onSelectScreen(node.id)}
                                    className={cn(
                                      'flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-150',
                                      theme.itemBg
                                    )}
                                  >
                                    <span className="font-mono text-xs font-semibold text-white">
                                      {node.code}
                                    </span>
                                    <Progress
                                      value={pct}
                                      aria-label={`${node.code} load`}
                                      className="flex-1"
                                      trackClassName="h-1.5 bg-black/30"
                                      indicatorClassName={barCls}
                                    />
                                    <span
                                      className={cn(
                                        'w-10 text-right font-mono text-[11px] font-semibold tabular-nums',
                                        !node.online
                                          ? 'text-rose-400'
                                          : node.paused
                                            ? 'text-amber-300'
                                            : 'text-white/90'
                                      )}
                                    >
                                      {!node.online ? (
                                        'DOWN'
                                      ) : (
                                        <AnimatedCounter value={pct} suffix="%" />
                                      )}
                                    </span>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </ScrollArea>
                      </>
                    ) : (
                      <>
                        <div className="flex shrink-0 items-center justify-between">
                          <span className="text-xs font-semibold text-white/85">Node Status</span>
                          <span className="font-mono text-[11px] text-white/45">
                            {activeNode!.code}
                          </span>
                        </div>
                        <dl className="flex shrink-0 flex-col gap-2 font-mono text-xs">
                          <div
                            className={cn(
                              'flex items-center justify-between rounded-xl px-3.5 py-2.5',
                              theme.elevatedBg
                            )}
                          >
                            <dt className="text-white/55">Health</dt>
                            <dd
                              className={cn(
                                'font-semibold',
                                activeNode!.online ? 'text-emerald-400' : 'text-rose-400'
                              )}
                            >
                              {activeNode!.health.toUpperCase()}
                            </dd>
                          </div>
                          <div
                            className={cn(
                              'flex items-center justify-between rounded-xl px-3.5 py-2.5',
                              theme.elevatedBg
                            )}
                          >
                            <dt className="text-white/55">Accepting Work</dt>
                            <dd className="font-semibold text-white">
                              {activeNode!.takesNewWork ? 'YES' : 'NO'}
                            </dd>
                          </div>
                          <div
                            className={cn(
                              'flex items-center justify-between rounded-xl px-3.5 py-2.5',
                              theme.elevatedBg
                            )}
                          >
                            <dt className="text-white/55">Handled</dt>
                            <dd className="tabular-nums text-white">
                              <AnimatedCounter value={activeNode!.totalHandled} />
                            </dd>
                          </div>
                          <div
                            className={cn(
                              'flex items-center justify-between rounded-xl px-3.5 py-2.5',
                              theme.elevatedBg
                            )}
                          >
                            <dt className="text-white/55">Errors</dt>
                            <dd
                              className={cn(
                                'tabular-nums font-semibold',
                                activeNode!.errorCount > 0 ? 'text-rose-400' : 'text-white/55'
                              )}
                            >
                              <AnimatedCounter value={activeNode!.errorCount} />
                            </dd>
                          </div>
                        </dl>

                        <div className="mt-1 flex min-h-0 flex-1 flex-col gap-2">
                          <span className="text-xs font-semibold text-white/75">
                            Recent Hits
                          </span>
                          <ScrollArea className="min-h-0 flex-1">
                            <div className="flex flex-col gap-1.5 pr-1 font-mono text-[11px]">
                              {filteredLogs.length === 0 ? (
                                <div className="py-4 text-center text-white/45">
                                  No recent hits
                                </div>
                              ) : (
                                filteredLogs.slice(0, 8).map((log) => (
                                  <div
                                    key={log.id}
                                    className={cn(
                                      'flex items-center justify-between rounded-lg px-3 py-1.5',
                                      theme.elevatedBg
                                    )}
                                  >
                                    <span className="text-white/55">{log.timestamp}</span>
                                    <span className="text-white/90">
                                      ×{log.routes[activeScreenId] ?? 0}
                                    </span>
                                    <span
                                      className={cn(
                                        'font-semibold',
                                        log.statusCode >= 500
                                          ? 'text-rose-400'
                                          : log.statusCode >= 400
                                            ? 'text-amber-300'
                                            : 'text-emerald-400'
                                      )}
                                    >
                                      {log.statusCode}
                                    </span>
                                  </div>
                                ))
                              )}
                            </div>
                          </ScrollArea>
                        </div>
                      </>
                    )}
                  </div>
                </TabsPanel>

                {/* Tab 2: Full-Height Borderless Activity Log */}
                <TabsPanel value="events" className="flex min-h-0 flex-1 flex-col">
                  <div
                    className={cn(
                      'flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl p-2 transition-colors duration-300',
                      theme.cardBg
                    )}
                  >
                    <ScrollArea className="min-h-0 flex-1">
                      <Table>
                        <TableHeader className={cn('border-0 backdrop-blur-none', theme.cardBg)}>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="text-white/55">Time</TableHead>
                            <TableHead className="text-white/55">Type</TableHead>
                            <TableHead className="text-white/55">Routed Nodes</TableHead>
                            <TableHead className="text-right text-white/55">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody className="divide-y-0">
                          {filteredLogs.length === 0 ? (
                            <TableRow className="hover:bg-transparent">
                              <TableCell
                                colSpan={4}
                                className="py-10 text-center font-sans text-white/50"
                              >
                                Waiting for live routing events...
                              </TableCell>
                            </TableRow>
                          ) : (
                            filteredLogs.map((log, idx) => {
                              const routeEntries = Object.entries(log.routes);
                              return (
                                <TableRow
                                  key={log.id}
                                  className={cn(
                                    idx % 2 === 1 ? 'bg-white/[0.025]' : 'bg-transparent',
                                    'hover:bg-white/[0.06]'
                                  )}
                                >
                                  <TableCell className="whitespace-nowrap text-white/60">
                                    {log.timestamp}
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap">
                                    <Badge
                                      size="sm"
                                      className={cn(
                                        'rounded-md border-0 font-mono',
                                        log.front
                                          ? 'bg-amber-400 text-slate-950'
                                          : cn(theme.elevatedBg, 'text-white/80')
                                      )}
                                    >
                                      {log.front ? 'FRONT' : 'BATCH'}
                                    </Badge>
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {routeEntries.length === 0 ? (
                                        <span className="text-white/40">—</span>
                                      ) : (
                                        routeEntries.map(([nodeId, count]) => (
                                          <Button
                                            key={nodeId}
                                            size="xs"
                                            onClick={() => onSelectScreen(nodeId)}
                                            className={cn(
                                              'h-5 border-0 px-2 font-mono text-[10.5px]',
                                              nodeId === activeScreenId
                                                ? theme.activeBtn
                                                : cn(theme.elevatedBg, 'text-white/85 hover:text-white')
                                            )}
                                          >
                                            {nodeId.toUpperCase()} ×{count}
                                          </Button>
                                        ))
                                      )}
                                    </div>
                                  </TableCell>
                                  <TableCell
                                    className={cn(
                                      'whitespace-nowrap text-right font-semibold',
                                      log.statusCode >= 500
                                        ? 'text-rose-400'
                                        : log.statusCode >= 400
                                          ? 'text-amber-300'
                                          : 'text-emerald-400'
                                    )}
                                  >
                                    {log.statusCode}
                                  </TableCell>
                                </TableRow>
                              );
                            })
                          )}
                        </TableBody>
                      </Table>
                    </ScrollArea>
                  </div>
                </TabsPanel>
              </>
            )}
          </DialogPanel>
        </Tabs>
      </DialogPopup>
    </Dialog>
  );
}
