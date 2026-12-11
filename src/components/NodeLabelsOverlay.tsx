import { ProjectedLabel } from '../types/router';

interface NodeLabelsOverlayProps {
  labels: ProjectedLabel[];
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (id: string) => void;
  onHover?: (id: string | null) => void;
}

export function NodeLabelsOverlay({
  labels,
  selectedId,
  hoveredId,
  onSelect,
  onHover,
}: NodeLabelsOverlayProps) {
  if (labels.length === 0) return null;

  return (
    <div className="fixed inset-0 z-10 pointer-events-none overflow-hidden">
      {labels.map((item) => {
        if (!item.visible) return null;
        const isSelected = selectedId === item.id;
        const isHovered = hoveredId === item.id;
        const isRouter = item.status === 'router';

        const statusColorClass =
          item.status === 'offline'
            ? 'text-slate-500 border-slate-800/80 border-l-slate-600'
            : item.status === 'paused'
              ? 'text-amber-200 border-amber-500/45 border-l-amber-400'
              : item.status === 'overloaded'
                ? 'text-rose-200 border-rose-500/45 border-l-rose-400'
                : item.status === 'elevated'
                  ? 'text-amber-200 border-amber-500/45 border-l-amber-400'
                  : isRouter
                    ? 'text-amber-200 border-amber-400/50 border-l-amber-400'
                    : 'text-slate-200 border-cyan-500/35 border-l-cyan-400';

        const sublabelColorClass =
          item.status === 'offline'
            ? 'text-rose-400'
            : item.status === 'paused'
              ? 'text-amber-300'
              : item.status === 'overloaded'
                ? 'text-rose-300'
                : isRouter || item.status === 'elevated'
                  ? 'text-amber-300'
                  : 'text-cyan-300';

        return (
          <button
            key={item.id}
            type="button"
            title="Double-click to select"
            onDoubleClick={() => onSelect(item.id)}
            onMouseEnter={() => onHover?.(item.id)}
            onMouseLeave={() => onHover?.(null)}
            style={{
              transform: `translate3d(${item.x}px, ${item.y}px, 0) translate(-50%, -100%)`,
            }}
            className={`absolute top-0 left-0 pointer-events-auto px-1.5 py-0.5 rounded-[3px] bg-black/62 backdrop-blur-sm border border-l-2 text-[10px] font-mono tracking-wide tabular-nums transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${statusColorClass} ${
              isSelected
                ? isRouter
                  ? 'border-amber-300 text-amber-50 ring-1 ring-amber-400/50'
                  : 'border-cyan-300 text-white ring-1 ring-cyan-400/50'
                : isHovered
                  ? isRouter
                    ? 'border-amber-300/90 text-amber-50'
                    : 'border-cyan-300/85 text-white'
                  : 'hover:border-cyan-300/75'
            }`}
          >
            <span className="font-semibold">{item.label}</span>
            <span className="mx-1.5 text-slate-600" aria-hidden="true">
              /
            </span>
            <span className={sublabelColorClass}>{item.sublabel}</span>
          </button>
        );
      })}
    </div>
  );
}
