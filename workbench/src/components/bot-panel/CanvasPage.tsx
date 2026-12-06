import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { LGraph, LGraphCanvas, LGraphNode, LiteGraph } from "@comfyorg/litegraph";
import { Maximize2, Minus, Play, Plus } from "lucide-react";

import { t } from "@/lib/i18n";
import { Select } from "@/components/Select";
import type { Bot } from "@/state/store";

import type { useBotSettingsDerived } from "../bot-settings/useBotSettingsDerived";
import type { CanvasApi, ParamDriven } from "./canvas-proto/api";
import { publishCanvasApi } from "./canvas-bridge";
import { LayoutA } from "./canvas-proto/layout-a";

import { CARD_DEFS, CARD_INDEX, type CardDef, type CardParam, type ParamKind, type ParamValue } from "./canvas-proto/cards";

const NODE_PREFIX = "mausbot/card/";
const TITLE_HEIGHT = 30;
const PORT_HIT = 20;

interface Theme {
  app: string;
  ink: string;
  inkSecondary: string;
  inkTertiary: string;
  accent: string;
  accentText: string;
  edge: string;
  hairline: string;
  card: string;
  raised: string;
  inset: string;
  identity: Record<string, string>;
}

function readTheme(element: HTMLElement): Theme {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    app: read("--color-app"),
    ink: read("--color-ink"),
    inkSecondary: read("--color-ink-secondary"),
    inkTertiary: read("--color-ink-tertiary"),
    accent: read("--color-accent"),
    accentText: read("--color-accent-text"),
    edge: read("--color-edge"),
    hairline: read("--color-hairline"),
    card: read("--color-card"),
    raised: read("--color-raised"),
    inset: read("--color-inset"),
    identity: Object.fromEntries(CARD_DEFS.map((def) => [def.key, read(def.colorVar)])),
  };
}

function applyGlobals(theme: Theme): void {
  LiteGraph.NODE_TEXT_COLOR = theme.ink;
  LiteGraph.NODE_TITLE_COLOR = theme.ink;
  LiteGraph.NODE_SELECTED_TITLE_COLOR = theme.accentText;
  LiteGraph.CONNECTING_LINK_COLOR = theme.accent;
  LiteGraph.EVENT_LINK_COLOR = theme.inkSecondary;
}

class CardCanvas extends LGraphCanvas {
  override drawNode(): void {
    // cards and links are DOM; the canvas keeps the dot grid, hit-testing and gestures
  }

  override drawConnections(): void {}
}

function cardBodyHeight(def: CardDef): number {
  return def.bodyHeight ?? Math.max(108, 12 + def.params.length * 34);
}

let nodeTypesRegistered = false;

function ensureNodeTypes(): void {
  if (nodeTypesRegistered) return;
  nodeTypesRegistered = true;
  for (const def of CARD_DEFS) {
    class CardNode extends LGraphNode {
      constructor() {
        super(def.label);
        this.title = def.label;
        this.resizable = false;
        this.properties = {};
        for (const param of def.params) this.properties[param.name] = param.value;
        for (const [name, type] of def.inputs) this.addInput(name, type);
        for (const [name, type] of def.outputs) this.addOutput(name, type);
        this.size = [236, cardBodyHeight(def)];
      }
    }
    try {
      LiteGraph.registerNodeType(NODE_PREFIX + def.key, CardNode);
    } catch {
      // a hot reload may have registered it already
    }
  }
}

function decorateNode(node: LGraphNode): void {
  const def = CARD_INDEX[node.type.replace(NODE_PREFIX, "")];
  if (def) node.boxcolor = `var(${def.colorVar})`;
}

function createCardNode(key: string): LGraphNode | null {
  const def = CARD_INDEX[key];
  const node = LiteGraph.createNode(NODE_PREFIX + key);
  if (!def || !node) return null;
  decorateNode(node);
  node.size = [236, cardBodyHeight(def)];
  return node;
}

function storageKey(botId: string): string {
  return `mausbot.canvas.v2.${botId}`;
}

interface CanvasGroupBox {
  id: string;
  title: string;
  nodes: Array<string | number>;
  collapsed: boolean;
}

function groupsKey(botId: string): string {
  return `mausbot.canvas.v2.${botId}.groups`;
}

function readGroups(botId: string): CanvasGroupBox[] {
  try {
    const raw = localStorage.getItem(groupsKey(botId));
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? (parsed as CanvasGroupBox[]) : [];
  } catch {
    return [];
  }
}

function persistGroups(botId: string, groups: CanvasGroupBox[]): void {
  try {
    localStorage.setItem(groupsKey(botId), JSON.stringify(groups));
  } catch {
    // storage is best-effort in the renderer
  }
}

function readSaved(botId: string): unknown {
  try {
    const raw = localStorage.getItem(storageKey(botId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function persistGraph(botId: string, graph: LGraph | null): void {
  if (!graph) return;
  try {
    localStorage.setItem(storageKey(botId), JSON.stringify(graph.serialize()));
  } catch {
    // storage is best-effort in the renderer
  }
}

function findFreeSpot(graph: LGraph, x: number, y: number, width: number, height: number): [number, number] {
  const gap = 18;
  let px = x;
  let py = y;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const overlaps = graph._nodes.some(
      (node) =>
        px < node.pos[0] + node.size[0] + gap &&
        px + width + gap > node.pos[0] &&
        py - TITLE_HEIGHT < node.pos[1] + node.size[1] + gap &&
        py + height + gap > node.pos[1] - TITLE_HEIGHT,
    );
    if (!overlaps) break;
    px += 30;
    py += 24;
  }
  return [px, py];
}

function addNode(graph: LGraph, key: string, position: [number, number]): LGraphNode | null {
  const node = createCardNode(key);
  if (!node) return null;
  node.pos = findFreeSpot(graph, position[0], position[1], node.size[0], node.size[1]);
  graph.add(node);
  return node;
}

function seed(graph: LGraph): Record<string, LGraphNode> {
  const script = addNode(graph, "text", [40, 30]);
  const persona = addNode(graph, "persona", [40, 250]);
  const engine = addNode(graph, "engine", [40, 470]);
  const knowledge = addNode(graph, "knowledge", [352, 30]);
  const retrieval = addNode(graph, "retrieval", [352, 280]);
  const skill = addNode(graph, "skill", [352, 500]);
  const memory = addNode(graph, "memory", [664, 280]);
  const chat = addNode(graph, "chat", [976, 250]);
  if (!script || !persona || !engine || !knowledge || !retrieval || !skill || !memory || !chat) return {};
  script.connect(0, persona, 0);
  knowledge.connect(0, retrieval, 0);
  engine.connect(0, chat, 0);
  persona.connect(0, chat, 1);
  skill.connect(0, chat, 2);
  retrieval.connect(0, chat, 3);
  memory.connect(0, chat, 4);
  script.connect(0, chat, 5);
  return { script, persona, engine, knowledge, retrieval, skill, memory, chat };
}

interface PortView {
  name: string;
  type: string;
  x: number;
  y: number;
}

interface ParamView {
  name: string;
  label: string;
  kind: ParamKind;
  value: ParamValue;
  options?: string[];
  min?: number;
  max?: number;
  driven?: ParamDriven;
}

interface NodeView {
  id: string | number;
  key: string;
  pos: [number, number];
  size: [number, number];
  inputs: PortView[];
  outputs: PortView[];
  params: ParamView[];
}

interface LinkView {
  id: number | string;
  a: [number, number];
  b: [number, number];
  type: string;
}

interface ViewState {
  offset: [number, number];
  scale: number;
  nodes: NodeView[];
  links: LinkView[];
}

const EMPTY_VIEW: ViewState = { offset: [0, 0], scale: 1, nodes: [], links: [] };

interface WireDrag {
  nodeId: string | number;
  slot: number;
  isOutput: boolean;
  type: string;
  from: [number, number];
  to: [number, number];
}

function wirePath(from: [number, number], to: [number, number]): string {
  const dx = Math.max(48, Math.abs(to[0] - from[0]) * 0.5);
  return `M ${from[0]} ${from[1]} C ${from[0] + dx} ${from[1]}, ${to[0] - dx} ${to[1]}, ${to[0]} ${to[1]}`;
}

const PORT_COLORS: Record<string, string> = {
  TEXT: "var(--identity-yellow)",
  INT: "var(--identity-coral)",
  BOOL: "var(--identity-silver)",
  COMBO: "var(--identity-green)",
  PERSONA: "var(--identity-purple)",
  ENGINE: "var(--identity-blue)",
  SKILL: "var(--identity-orange)",
  KB: "var(--identity-cyan)",
  CONTEXT: "var(--identity-teal)",
  MEMORY: "var(--identity-pink)",
};

function typeVar(type: string, theme: Theme): string {
  return PORT_COLORS[type] ?? theme.inkTertiary;
}

function compatible(from: string, to: string): boolean {
  return from === to || from === "*" || to === "*";
}

const inlineInput =
  "h-6 min-w-0 flex-1 rounded-[6px] border border-hairline/70 bg-inset px-1.5 text-[12px] text-ink outline-none focus:border-accent-border";

function ParamControl({
  param,
  value,
  onChange,
  compact = true,
}: {
  param: CardParam | ParamView;
  value: ParamValue;
  onChange: (value: ParamValue) => void;
  compact?: boolean;
}) {
  const stop = (event: ReactPointerEvent) => event.stopPropagation();
  if (param.kind === "toggle") {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(value)}
        onPointerDown={stop}
        onClick={(event) => {
          event.stopPropagation();
          onChange(!value);
        }}
        className={`pointer-events-auto h-5 rounded-full border px-2 text-[11px] ${
          value ? "border-accent-border text-accent-text" : "border-hairline text-ink-tertiary"
        }`}
      >
        {value ? "开" : "关"}
      </button>
    );
  }
  if (param.kind === "combo") {
    return (
      <span className="pointer-events-auto min-w-0 flex-1" onPointerDown={stop}>
        <Select size="sm" className="w-full" value={String(value)} onChange={(event) => onChange(event.target.value)}>
          {(param.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
      </span>
    );
  }
  if (param.kind === "longtext") {
    return (
      <textarea
        value={String(value)}
        onPointerDown={stop}
        onChange={(event) => onChange(event.target.value)}
        className="pointer-events-auto min-h-[72px] w-full resize-none rounded-[6px] border border-hairline/70 bg-inset px-1.5 py-1 text-[12px] leading-4 text-ink outline-none focus:border-accent-border"
      />
    );
  }
  if (param.kind === "number") {
    return (
      <input
        type="number"
        value={Number(value)}
        min={param.min}
        max={param.max}
        onPointerDown={stop}
        onChange={(event) => onChange(Number(event.target.value))}
        className={`${inlineInput} pointer-events-auto ${compact ? "max-w-[64px]" : ""}`}
      />
    );
  }
  return (
    <input
      type="text"
      value={String(value)}
      onPointerDown={stop}
      onChange={(event) => onChange(event.target.value)}
      className={`${inlineInput} pointer-events-auto`}
    />
  );
}

function CardView({
  node,
  selected,
  onParam,
  onStartDrag,
  onStartWire,
  onSpawnPrimitive,
  runState,
  picked,
  onTogglePick,
}: {
  node: NodeView;
  selected: boolean;
  onParam: (nodeId: string | number, name: string, value: ParamValue) => void;
  onStartDrag: (event: ReactPointerEvent, node: NodeView) => void;
  onStartWire: (event: ReactPointerEvent, node: NodeView, slot: number, isOutput: boolean, type: string) => void;
  onSpawnPrimitive: (node: NodeView, slot: number, type: string) => void;
  runState?: "pending" | "running" | "done";
  picked?: boolean;
  onTogglePick: (id: string | number) => void;
}) {
  const def = CARD_INDEX[node.key];
  if (!def) return null;
  const accent = `var(${def.colorVar})`;

  const frame: CSSProperties = {
    left: node.pos[0],
    top: node.pos[1] - TITLE_HEIGHT,
    width: node.size[0],
    height: node.size[1] + TITLE_HEIGHT,
  };

  return (
    <div
      data-card-node={node.key}
      data-run={runState}
      style={frame}
      className={`pointer-events-none absolute overflow-hidden rounded-[8px] border bg-card shadow-[0_1px_3px_rgba(0,0,0,0.10)] ${
        picked ? "border-accent ring-2 ring-accent/50" : selected ? "border-accent" : "border-hairline"
      }`}
    >
      <div
        data-card-head
        onPointerDown={(event) => {
          if (event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();
            onTogglePick(node.id);
            return;
          }
          onStartDrag(event, node);
        }}
        className="pointer-events-auto flex h-[30px] cursor-grab items-center gap-1.5 px-2.5"
        style={{ backgroundColor: accent }}
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-white/80" />
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-white">{def.label}</span>
        {runState === "running" && <span className="shrink-0 rounded-full bg-white px-1.5 text-[10px] leading-4 text-ink">运行中</span>}
        {runState === "done" && <span className="shrink-0 rounded-full bg-white/25 px-1.5 text-[10px] leading-4 text-white">✓</span>}
        {def.output ? (
          <span className="shrink-0 rounded-full bg-white/20 px-1.5 text-[10px] leading-4 text-white">输出</span>
        ) : (
          <span className="shrink-0 rounded-full bg-white/15 px-1.5 text-[10px] leading-4 text-white/90">{node.inputs.length}→{node.outputs.length}</span>
        )}
      </div>

      {def.note || node.key === "text" ? (
        <div className="absolute inset-x-0 bottom-0 top-[30px] p-2">
          <textarea
            dir="auto"
            value={String(node.params[0]?.value ?? "")}
            onPointerDown={(event) => event.stopPropagation()}
            onChange={(event) => onParam(node.id, "text", event.target.value)}
            className="pointer-events-auto h-full w-full resize-none rounded-[6px] border border-hairline/70 bg-inset p-1.5 text-[12px] leading-4 text-ink outline-none focus:border-accent-border"
          />
        </div>
      ) : (
        <div className="space-y-1.5 px-2 pb-2 pt-2">
          {node.params.map((param) => (param.kind === "longtext" ? (
            <label key={param.name} className="block">
              <span className="mb-1 flex items-center gap-1 text-[11px] text-ink-tertiary">
                <span className="truncate">{param.label}</span>
                {param.driven && <span data-driven={param.name} title={`来自 ${param.driven.from}`} className="truncate text-ink-secondary">← {param.driven.from}</span>}
              </span>
              <textarea
                dir="auto"
                value={String(param.value)}
                onPointerDown={(event) => event.stopPropagation()}
                onChange={(event) => onParam(node.id, param.name, event.target.value)}
                className="pointer-events-auto h-[78px] w-full resize-none rounded-[6px] border border-hairline/70 bg-inset p-1.5 text-[12px] leading-4 text-ink outline-none focus:border-accent-border"
              />
            </label>
          ) : (
            <div key={param.name} className="flex items-center gap-2 text-[11px]">
              <span className="w-[46px] shrink-0 truncate text-ink-tertiary">{param.label}</span>
              <ParamControl param={param} value={param.value} onChange={(value) => onParam(node.id, param.name, value)} />
              {param.driven && (
                <span data-driven={param.name} title={`来自 ${param.driven.from}，运行时会盖过这里的值`} className="shrink-0 truncate text-[10px] text-ink-secondary">← {param.driven.from}</span>
              )}
            </div>
          )))}
        </div>
      )}

      {node.inputs.map((port, index) => (
        <span
          key={`in-${port.name}`}
          data-port={`in-${node.id}-${index}`}
          title={`${port.name} · ${port.type}（双击自动接一张原始卡）`}
          onPointerDown={(event) => onStartWire(event, node, index, false, port.type)}
          onDoubleClick={(event) => {
            event.stopPropagation();
            onSpawnPrimitive(node, index, port.type);
          }}
          style={{ top: port.y + TITLE_HEIGHT - PORT_HIT / 2, left: -PORT_HIT / 2 }}
          className="pointer-events-auto absolute flex h-5 w-5 items-center justify-center"
        >
          <span className="h-2.5 w-2.5 rounded-full border-2 border-white bg-card shadow-sm" />
        </span>
      ))}
      {node.outputs.map((port, index) => (
        <span
          key={`out-${port.name}`}
          data-port={`out-${node.id}-${index}`}
          title={`${port.name} · ${port.type}`}
          onPointerDown={(event) => onStartWire(event, node, index, true, port.type)}
          style={{ top: port.y + TITLE_HEIGHT - PORT_HIT / 2, right: -PORT_HIT / 2 }}
          className="pointer-events-auto absolute flex h-5 w-5 items-center justify-center"
        >
          <span className="h-2.5 w-2.5 rounded-full border-2 border-white shadow-sm" style={{ backgroundColor: accent }} />
        </span>
      ))}
    </div>
  );
}

export function CanvasPage({ bot, derived, onBack }: { bot: Bot; derived?: ReturnType<typeof useBotSettingsDerived>; onBack?: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<LGraph | null>(null);
  const canvasRef = useRef<CardCanvas | null>(null);
  const boardRef = useRef<HTMLCanvasElement | null>(null);
  const nodeDragRef = useRef<{ id: string | number; startX: number; startY: number; pos: [number, number] } | null>(null);
  const wireRef = useRef<WireDrag | null>(null);
  const viewRef = useRef<ViewState>(EMPTY_VIEW);

  const [view, setView] = useState<ViewState>(EMPTY_VIEW);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [selectedId, setSelectedId] = useState<string | number | null>(null);
  const [run, setRun] = useState<{ order: Array<string | number>; step: number } | null>(null);
  const [groups, setGroups] = useState<CanvasGroupBox[]>(() => readGroups(bot.id));
  const [picked, setPicked] = useState<Set<string | number>>(() => new Set());
  const [wire, setWire] = useState<WireDrag | null>(null);
  const [inset, setInset] = useState(0);
  const [panelInset, setPanelInset] = useState(0);
  const [, setRevision] = useState(0);

  useEffect(() => {
    // The panel mounts with the canvas and can land a frame or more later, so the canvas keeps reading its edge while
    // it arrives instead of measuring once against nothing.
    const start = performance.now();
    let frame = 0;
    let observed: HTMLElement | null = null;
    let observer: ResizeObserver | null = null;
    const readPanel = () => {
      const panel = observed ?? document.getElementById("bot-panel");
      if (panel && !observed) {
        observed = panel;
        observer = new ResizeObserver(readPanel);
        observer.observe(panel);
      }
      const rect = panel?.getBoundingClientRect();
      const visible = rect && rect.width > 0 && rect.left > 0 && rect.left < window.innerWidth;
      setPanelInset(visible ? Math.max(0, Math.round(window.innerWidth - rect.left)) : 0);
    };
    const poll = () => {
      readPanel();
      if (performance.now() - start < 1500) frame = requestAnimationFrame(poll);
    };
    poll();
    window.addEventListener("resize", readPanel);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", readPanel);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    const sidebar = document.querySelector<HTMLElement>("[data-sidebar]");
    const update = () => {
      if (!sidebar || window.innerWidth < 900) {
        setInset(0);
        return;
      }
      const rect = sidebar.getBoundingClientRect();
      setInset(Math.max(0, Math.round(rect.right)));
    };
    update();
    if (!sidebar) return;
    const observer = new ResizeObserver(update);
    observer.observe(sidebar);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    const shell = shellRef.current;
    if (!host || !shell) return;

    const theme = readTheme(shell);
    setTheme(theme);
    applyGlobals(theme);
    ensureNodeTypes();

    const board = document.createElement("canvas");
    board.className = "block h-full w-full";
    host.appendChild(board);
    boardRef.current = board;

    const graph = new LGraph();
    const canvas = new CardCanvas(board, graph);
    graphRef.current = graph;
    canvasRef.current = canvas;

    canvas.clear_background_color = theme.app;
    canvas.render_canvas_border = false;
    canvas.show_info = false;
    canvas.background_image = "";

    let framedWidth = 0;
    const resize = () => {
      const rect = host.getBoundingClientRect();
      board.width = Math.max(1, Math.round(rect.width));
      board.height = Math.max(1, Math.round(rect.height));
      canvas.setDirty(true, true);
      if (Math.abs(rect.width - framedWidth) > 40) {
        framedWidth = rect.width;
        requestAnimationFrame(() => frameGraph());
      }
    };
    resize();

    const dotStep = 26;
    canvas.onDrawBackground = (ctx, visibleArea: unknown) => {
      const [x, y, width, height] = visibleArea as [number, number, number, number];
      let step = dotStep;
      while (step * canvas.ds.scale < 14) step *= 4;
      const radius = Math.max(0.6, 1.1 / canvas.ds.scale);
      ctx.fillStyle = theme.edge;
      for (let gx = Math.floor(x / step) * step; gx < x + width; gx += step) {
        for (let gy = Math.floor(y / step) * step; gy < y + height; gy += step) {
          ctx.beginPath();
          ctx.arc(gx, gy, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const saved = readSaved(bot.id);
    if (saved) {
      graph.configure(saved as Parameters<LGraph["configure"]>[0]);
      for (const node of graph._nodes) decorateNode(node);
    } else {
      const made = seed(graph);
      if (made.script && made.persona) setGroups([{ id: "g-open", title: "开场", nodes: [made.script.id, made.persona.id], collapsed: false }]);
    }

    const frameGraph = () => {
      const nodes = graph._nodes;
      if (nodes.length === 0) return;
      const rect = host.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 80) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const node of nodes) {
        minX = Math.min(minX, node.pos[0]);
        minY = Math.min(minY, node.pos[1] - TITLE_HEIGHT);
        maxX = Math.max(maxX, node.pos[0] + node.size[0]);
        maxY = Math.max(maxY, node.pos[1] + node.size[1]);
      }
      const width = maxX - minX;
      const height = maxY - minY;
      const scale = Math.min(1, Math.max(0.3, Math.min(rect.width / (width + 112), rect.height / (height + 112))));
      canvas.ds.scale = scale;
      canvas.ds.offset = [
        rect.width / (2 * scale) - (minX + maxX) / 2,
        rect.height / (2 * scale) - (minY + maxY) / 2,
      ];
      canvas.setDirty(true, true);
    };
    frameGraph();
    requestAnimationFrame(frameGraph);

    graph.onAfterChange = () => {
      persistGraph(bot.id, graph);
      setRevision((value) => value + 1);
    };
    canvas.onNodeSelected = (node) => setSelectedId(node.id);
    canvas.onNodeDeselected = () => setSelectedId(null);

    graph.start();

    const clearOnBlank = (event: PointerEvent) => {
      const rect = board.getBoundingClientRect();
      const [x, y] = canvas.ds.convertCanvasToOffset([event.clientX - rect.left, event.clientY - rect.top]);
      if (graph.getNodeOnPos(x, y, graph._nodes) !== null) return;
      canvas.deselectAllNodes();
      setSelectedId(null);
    };
    board.addEventListener("pointerdown", clearOnBlank, true);

    let signature = "";
    let frameId = 0;
    const sample = () => {
      frameId = requestAnimationFrame(sample);
      const ds = canvas.ds;
      const byId = new Map<string | number, NodeView>();
      const nodes: NodeView[] = graph._nodes.map((node) => {
        const key = node.type.startsWith(NODE_PREFIX) ? node.type.slice(NODE_PREFIX.length) : "";
        const def = CARD_INDEX[key];
        const properties = node.properties ?? {};
        const inputViews: PortView[] = (def?.inputs ?? []).map(([name, type], index) => {
          const point = node.getConnectionPos(true, index);
          return { name, type, x: point[0] - node.pos[0], y: point[1] - node.pos[1] };
        });
        const outputViews: PortView[] = (def?.outputs ?? []).map(([name, type], index) => {
          const point = node.getConnectionPos(false, index);
          return { name, type, x: point[0] - node.pos[0], y: point[1] - node.pos[1] };
        });
        const driven: Record<string, ParamDriven> = {};
        (def?.inputs ?? []).forEach(([, , param], index) => {
          if (!param) return;
          const linkId = node.inputs[index]?.link;
          if (linkId == null) return;
          const link = graph.links.get(Number(linkId));
          const origin = link ? graph.getNodeById(link.origin_id) : null;
          const originDef = origin ? CARD_INDEX[origin.type.replace(NODE_PREFIX, "")] : undefined;
          if (!origin || !originDef) return;
          const source = origin.properties?.[originDef.params[0]?.name ?? ""];
          driven[param] = { from: originDef.label, value: source == null ? "" : String(source) };
        });

        const view: NodeView = {
          id: node.id,
          key,
          pos: [node.pos[0], node.pos[1]],
          size: [node.size[0], node.size[1]],
          inputs: inputViews,
          outputs: outputViews,
          params: (def?.params ?? []).map((param) => ({
            name: param.name,
            label: param.label,
            kind: param.kind,
            options: param.options,
            min: param.min,
            max: param.max,
            value: (properties[param.name] as ParamValue | undefined) ?? param.value,
            driven: driven[param.name],
          })),
        };
        byId.set(node.id, view);
        return view;
      });

      const links: LinkView[] = [];
      for (const link of graph.links.values()) {
        const from = byId.get(link.origin_id);
        const to = byId.get(link.target_id);
        if (!from || !to) continue;
        const fromPort = from.outputs[link.origin_slot];
        const toPort = to.inputs[link.target_slot];
        if (!fromPort || !toPort) continue;
        links.push({
          id: link.id,
          a: [from.pos[0] + fromPort.x, from.pos[1] + fromPort.y],
          b: [to.pos[0] + toPort.x, to.pos[1] + toPort.y],
          type: toPort.type,
        });
      }

      const next: ViewState = { offset: [ds.offset[0], ds.offset[1]], scale: ds.scale, nodes, links };
      const nextSignature = JSON.stringify(next);
      if (nextSignature !== signature) {
        signature = nextSignature;
        setView(next);
      }
    };
    frameId = requestAnimationFrame(sample);

    const observer = new ResizeObserver(resize);
    observer.observe(host);

    return () => {
      cancelAnimationFrame(frameId);
      board.removeEventListener("pointerdown", clearOnBlank, true);
      observer.disconnect();
      graph.stop();
      host.removeChild(board);
      graphRef.current = null;
      canvasRef.current = null;
      boardRef.current = null;
    };
  }, [bot.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (selectedId != null) {
        canvasRef.current?.deselectAllNodes();
        setSelectedId(null);
        return;
      }
      onBack?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onBack, selectedId]);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const toGraph = useCallback((clientX: number, clientY: number): [number, number] => {
    const board = boardRef.current;
    const canvas = canvasRef.current;
    if (!board || !canvas) return [0, 0];
    const rect = board.getBoundingClientRect();
    const point = canvas.ds.convertCanvasToOffset([clientX - rect.left, clientY - rect.top]);
    return [point[0], point[1]];
  }, []);

  const setParam = useCallback(
    (nodeId: string | number, name: string, value: ParamValue) => {
      const graph = graphRef.current;
      const node = graph?.getNodeById(nodeId);
      if (!graph || !node) return;
      node.properties = { ...node.properties, [name]: value };
      persistGraph(bot.id, graph);
      setRevision((current) => current + 1);
    },
    [bot.id],
  );

  const onStartDrag = useCallback((event: ReactPointerEvent, node: NodeView) => {
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    nodeDragRef.current = { id: node.id, startX: event.clientX, startY: event.clientY, pos: [node.pos[0], node.pos[1]] };
    setSelectedId(node.id);
  }, []);

  const onStartWire = useCallback(
    (event: ReactPointerEvent, node: NodeView, slot: number, isOutput: boolean, type: string) => {
      event.preventDefault();
      event.stopPropagation();
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      const port = isOutput ? node.outputs[slot] : node.inputs[slot];
      if (!port) return;
      const origin: [number, number] = [node.pos[0] + port.x, node.pos[1] + port.y];
      const draft: WireDrag = { nodeId: node.id, slot, isOutput, type, from: origin, to: toGraph(event.clientX, event.clientY) };
      wireRef.current = draft;
      setWire(draft);
    },
    [toGraph],
  );

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const current = wireRef.current;
      if (!current) return;
      const next = { ...current, to: toGraph(event.clientX, event.clientY) };
      wireRef.current = next;
      setWire(next);
    };
    const finish = (event: PointerEvent) => {
      const target = wireRef.current;
      if (!target) return;
      wireRef.current = null;
      setWire(null);
      const graph = graphRef.current;
      const canvas = canvasRef.current;
      if (!graph || !canvas) return;
      const point = toGraph(event.clientX, event.clientY);
      let bestNode: NodeView | null = null;
      let bestSlot = -1;
      let bestDist = PORT_HIT * 1.4;
      for (const node of viewRef.current.nodes) {
        if (node.id === target.nodeId) continue;
        const ports = target.isOutput ? node.inputs : node.outputs;
        for (let index = 0; index < ports.length; index += 1) {
          const port = ports[index]!;
          if (!compatible(target.type, port.type)) continue;
          const dist = Math.hypot(node.pos[0] + port.x - point[0], node.pos[1] + port.y - point[1]);
          if (dist < bestDist) {
            bestDist = dist;
            bestNode = node;
            bestSlot = index;
          }
        }
      }
      if (!bestNode) return;
      const sourceNode = graph.getNodeById(target.nodeId);
      const targetNode = graph.getNodeById(bestNode.id);
      if (!sourceNode || !targetNode) return;
      if (target.isOutput) sourceNode.connect(target.slot, targetNode, bestSlot);
      else targetNode.connect(bestSlot, sourceNode, target.slot);
      canvas.setDirty(true, true);
      persistGraph(bot.id, graph);
      setRevision((current) => current + 1);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
    };
  }, [toGraph, bot.id]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = nodeDragRef.current;
      const graph = graphRef.current;
      const canvas = canvasRef.current;
      if (!drag || !graph || !canvas) return;
      const node = graph.getNodeById(drag.id);
      if (!node) return;
      const scale = canvas.ds.scale;
      node.pos = [drag.pos[0] + (event.clientX - drag.startX) / scale, drag.pos[1] + (event.clientY - drag.startY) / scale];
      canvas.setDirty(true, true);
    };
    const up = () => {
      if (!nodeDragRef.current) return;
      nodeDragRef.current = null;
      persistGraph(bot.id, graphRef.current);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [bot.id]);

  const addNodeAt = useCallback(
    (key: string, x: number, y: number) => {
      const graph = graphRef.current;
      if (!graph) return;
      const node = createCardNode(key);
      if (!node) return;
      node.pos = findFreeSpot(graph, x, y, node.size[0], node.size[1]);
      graph.add(node);
      setSelectedId(node.id);
      graph.setDirtyCanvas(true, true);
      persistGraph(bot.id, graph);
      setRevision((value) => value + 1);
    },
    [bot.id],
  );

  const addFromLibrary = useCallback(
    (key: string) => {
      const canvas = canvasRef.current;
      const board = boardRef.current;
      if (!canvas || !board) return;
      const [cx, cy] = canvas.ds.convertCanvasToOffset([board.width / 2, board.height / 2]);
      addNodeAt(key, Math.round(cx - 118), Math.round(cy - 46));
    },
    [addNodeAt],
  );

  const spawnPrimitive = useCallback((view: NodeView, slot: number, type: string) => {
    const graph = graphRef.current;
    const target = graph?.getNodeById(view.id);
    if (!graph || !target) return;
    const key = type === "TEXT" ? "text" : type === "INT" ? "number" : type === "BOOL" ? "toggle" : null;
    if (!key) return;
    const created = createCardNode(key);
    if (!created) return;
    const [px, py] = target.getConnectionPos(true, slot);
    created.pos = findFreeSpot(graph, px - 300, py - 30, created.size[0], created.size[1]);
    graph.add(created);
    created.connect(0, target, slot);
    graph.setDirtyCanvas(true, true);
    persistGraph(bot.id, graph);
    setRevision((value) => value + 1);
  }, [bot.id]);

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const key = event.dataTransfer.getData("text/plain");
    if (!CARD_INDEX[key]) return;
    const [gx, gy] = toGraph(event.clientX, event.clientY);
    addNodeAt(key, Math.round(gx - 118), Math.round(gy - 30));
  };

  const zoomBy = (factor: number) => {
    const canvas = canvasRef.current;
    const board = boardRef.current;
    if (!canvas || !board) return;
    const next = Math.min(2, Math.max(0.25, canvas.ds.scale * factor));
    canvas.setZoom(next, [board.width / 2, board.height / 2]);
  };

  const fit = useCallback(() => {
    const graph = graphRef.current;
    const canvas = canvasRef.current;
    const board = boardRef.current;
    if (!graph || !canvas || !board || graph._nodes.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of graph._nodes) {
      minX = Math.min(minX, node.pos[0]);
      minY = Math.min(minY, node.pos[1] - TITLE_HEIGHT);
      maxX = Math.max(maxX, node.pos[0] + node.size[0]);
      maxY = Math.max(maxY, node.pos[1] + node.size[1]);
    }
    const scale = Math.min(1, Math.max(0.3, Math.min(board.width / (maxX - minX + 112), board.height / (maxY - minY + 112))));
    canvas.ds.scale = scale;
    canvas.ds.offset = [
      board.width / (2 * scale) - (minX + maxX) / 2,
      board.height / (2 * scale) - (minY + maxY) / 2,
    ];
    canvas.setDirty(true, true);
  }, []);

  const reset = () => {
    const graph = graphRef.current;
    if (!graph) return;
    graph.clear();
    const made = seed(graph);
    setGroups(made.script && made.persona ? [{ id: "g-open", title: "开场", nodes: [made.script.id, made.persona.id], collapsed: false }] : []);
    setPicked(new Set());
    graph.setDirtyCanvas(true, true);
    setSelectedId(null);
    persistGraph(bot.id, graph);
    setRevision((value) => value + 1);
    fit();
  };

  useEffect(() => {
    persistGroups(bot.id, groups);
  }, [bot.id, groups]);

  const folded = new Set(groups.filter((group) => group.collapsed).flatMap((group) => group.nodes));
  const groupBoxes = useMemo(() => groups.flatMap((group) => {
    const members = view.nodes.filter((node) => group.nodes.includes(node.id));
    if (members.length === 0) return [];
    const left = Math.min(...members.map((node) => node.pos[0])) - 14;
    const top = Math.min(...members.map((node) => node.pos[1] - TITLE_HEIGHT)) - 34;
    const right = Math.max(...members.map((node) => node.pos[0] + node.size[0])) + 14;
    const bottom = Math.max(...members.map((node) => node.pos[1] + node.size[1])) + 14;
    return [{ ...group, left, top, width: right - left, height: bottom - top }];
  }), [groups, view.nodes]);

  const groupPicked = () => {
    if (picked.size < 2) return;
    setGroups((current) => [...current, { id: `g${Date.now()}`, title: `剧本 ${current.length + 1}`, nodes: [...picked], collapsed: false }]);
    setPicked(new Set());
  };
  const toggleFold = (id: string) => setGroups((current) => current.map((group) => (group.id === id ? { ...group, collapsed: !group.collapsed } : group)));
  const renameGroup = (id: string, title: string) => setGroups((current) => current.map((group) => (group.id === id ? { ...group, title } : group)));
  const ungroup = (id: string) => setGroups((current) => current.filter((group) => group.id !== id));
  const togglePick = (id: string | number) => setPicked((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const runnable = view.nodes.some((node) => CARD_INDEX[node.key]?.output);

  const runStateOf = (id: string | number): "pending" | "running" | "done" | undefined => {
    if (!run) return undefined;
    const index = run.order.indexOf(id);
    if (index < 0) return undefined;
    if (index < run.step) return "done";
    return index === run.step ? "running" : "pending";
  };

  const startRun = () => {
    const graph = graphRef.current;
    if (!graph) return;
    const outputs = graph._nodes.filter((node) => CARD_INDEX[node.type.replace(NODE_PREFIX, "")]?.output);
    if (outputs.length === 0) return;
    const need = new Set<string | number>();
    const stack: Array<string | number> = outputs.map((node) => node.id);
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (need.has(id)) continue;
      need.add(id);
      for (const link of graph.links.values()) if (link.target_id === id) stack.push(link.origin_id);
    }
    const indegree = new Map<string | number, number>();
    for (const id of need) indegree.set(id, 0);
    for (const link of graph.links.values()) {
      if (need.has(link.origin_id) && need.has(link.target_id)) indegree.set(link.target_id, (indegree.get(link.target_id) ?? 0) + 1);
    }
    const order: Array<string | number> = [];
    const ready = [...need].filter((id) => (indegree.get(id) ?? 0) === 0);
    while (ready.length > 0) {
      const id = ready.shift()!;
      order.push(id);
      for (const link of graph.links.values()) {
        if (link.origin_id !== id || !need.has(link.target_id)) continue;
        const left = (indegree.get(link.target_id) ?? 1) - 1;
        indegree.set(link.target_id, left);
        if (left === 0) ready.push(link.target_id);
      }
    }
    setRun({ order, step: 0 });
  };

  useEffect(() => {
    if (!run) return;
    if (run.step >= run.order.length) {
      const done = setTimeout(() => setRun(null), 1400);
      return () => clearTimeout(done);
    }
    const next = setTimeout(() => setRun((current) => (current ? { ...current, step: current.step + 1 } : current)), 260);
    return () => clearTimeout(next);
  }, [run]);

  const selectedNode = selectedId == null ? null : graphRef.current?.getNodeById(selectedId) ?? null;
  const selectedDef = selectedNode ? CARD_INDEX[selectedNode.type.replace(NODE_PREFIX, "")] : undefined;

  const removeSelected = () => {
    const graph = graphRef.current;
    if (!graph || !selectedNode) return;
    graph.remove(selectedNode);
    setSelectedId(null);
    graph.setDirtyCanvas(true, true);
    persistGraph(bot.id, graph);
    setRevision((current) => current + 1);
  };

  const labels: CanvasApi["labels"] = {
    search: t("botCanvas.search"),
    inputs: t("botCanvas.inputs"),
    outputs: t("botCanvas.outputs"),
    deleteCard: t("botCanvas.deleteCard"),
    reset: t("engines.reset"),
    hint: t("botCanvas.hint"),
    roleHint: t("botCanvas.roleHint", { name: bot.name }),
  };

  const canvas = (
    <div
      data-canvas-shell
      className="relative min-w-0 flex-1"
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <div ref={hostRef} data-canvas-board className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute left-0 top-0"
          style={{
            transform: `translate(${view.offset[0] * view.scale}px, ${view.offset[1] * view.scale}px) scale(${view.scale})`,
            transformOrigin: "0 0",
          }}
        >
          {groupBoxes.map((group) => (
            <div
              key={group.id}
              data-canvas-groupbox={group.id}
              style={{ left: group.left, top: group.top, width: group.width, height: group.height }}
              className="pointer-events-none absolute rounded-[12px] border-2 border-dashed border-hairline"
            >
              <div className="pointer-events-auto absolute -top-[30px] left-0 flex items-center gap-0.5 rounded-full border border-hairline bg-menu/95 py-0.5 pl-2 pr-1">
                <input
                  value={group.title}
                  onChange={(event) => renameGroup(group.id, event.target.value)}
                  aria-label="组名"
                  className="w-[86px] bg-transparent text-[12px] text-ink outline-none"
                />
                <button type="button" onClick={() => toggleFold(group.id)} className="rounded-full px-1.5 text-[11px] text-ink-secondary hover:bg-ink/[0.06]">
                  {group.collapsed ? "展开" : "收起"}
                </button>
                <button type="button" onClick={() => ungroup(group.id)} className="rounded-full px-1.5 text-[11px] text-ink-tertiary hover:bg-ink/[0.06]">
                  解散
                </button>
              </div>
            </div>
          ))}

          {groupBoxes.filter((group) => group.collapsed).map((group) => (
            <div
              key={`folded-${group.id}`}
              data-folded-group={group.id}
              style={{ left: group.left, top: group.top }}
              className="pointer-events-auto absolute w-[236px] overflow-hidden rounded-[8px] border border-hairline bg-card shadow-[0_1px_3px_rgba(0,0,0,0.10)]"
            >
              <div className="flex h-[30px] items-center gap-1.5 px-2.5" style={{ backgroundColor: "var(--identity-silver)" }}>
                <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-white">组 · {group.title}</span>
                <span className="shrink-0 rounded-full bg-white/20 px-1.5 text-[10px] leading-4 text-white">{group.nodes.length} 张</span>
              </div>
              <div className="flex items-center justify-between gap-2 px-2 py-2">
                <span className="text-[11px] text-ink-secondary">已收起</span>
                <button type="button" onClick={() => toggleFold(group.id)} className="rounded-full border border-hairline px-2 py-0.5 text-[11px] text-ink-secondary hover:bg-ink/[0.06]">
                  展开
                </button>
              </div>
            </div>
          ))}

          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1}>
            {view.links.map((link) => (
              <path
                key={link.id}
                d={wirePath(link.a, link.b)}
                fill="none"
                stroke={theme ? typeVar(link.type, theme) : "transparent"}
                strokeWidth={2}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {wire && (
              <path
                data-wire-draft
                d={wirePath(wire.isOutput ? wire.from : wire.to, wire.isOutput ? wire.to : wire.from)}
                fill="none"
                stroke="var(--color-accent)"
                strokeWidth={2}
                strokeDasharray="6 4"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>

          {view.nodes.filter((node) => !folded.has(node.id)).map((node) => (
            <CardView
              key={node.id}
              node={node}
              selected={node.id === selectedId}
              onParam={setParam}
              onStartDrag={onStartDrag}
              onStartWire={onStartWire}
              onSpawnPrimitive={spawnPrimitive}
              runState={runStateOf(node.id)}
              picked={picked.has(node.id)}
              onTogglePick={togglePick}
            />
          ))}
        </div>
      </div>
    </div>
  );

  const runControls = (
    <div data-canvas-run className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-hairline bg-menu/95 py-0.5 pl-1 pr-2.5 shadow-sm">
      <button
        type="button"
        onClick={startRun}
        disabled={!runnable || run != null}
        title={runnable ? "模拟运行：按连线顺序走一遍，不调用引擎" : "缺少对话卡（输出卡），不能运行"}
        className="inline-flex h-6 items-center gap-1 rounded-full bg-accent px-2 text-[11px] font-medium text-accent-text disabled:opacity-45"
      >
        <Play size={11} aria-hidden="true" /> 运行
      </button>
      {picked.size >= 2 && (
        <button
          type="button"
          onClick={groupPicked}
          className="inline-flex h-6 items-center rounded-full border border-hairline px-2 text-[11px] text-ink-secondary hover:bg-ink/[0.06]"
        >
          收成一组（{picked.size}）
        </button>
      )}
      <span data-canvas-run-state className="text-[11px] text-ink-tertiary">
        {run ? (run.step >= run.order.length ? "完成（模拟）" : `${run.step + 1} / ${run.order.length}`) : runnable ? "模拟" : "没有输出卡"}
      </span>
    </div>
  );

  const zoomControls = (
    <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-hairline bg-menu/95 p-0.5 shadow-sm">
      <button
        type="button"
        onClick={() => zoomBy(1 / 1.2)}
        aria-label={t("botCanvas.zoomOut")}
        className="inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"
      >
        <Minus size={12} aria-hidden="true" />
      </button>
      <span data-canvas-zoom className="min-w-[38px] text-center text-[11px] text-ink-secondary">
        {Math.round(view.scale * 100)}%
      </span>
      <button
        type="button"
        onClick={() => zoomBy(1.2)}
        aria-label={t("botCanvas.zoomIn")}
        className="inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"
      >
        <Plus size={12} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={fit}
        aria-label={t("botCanvas.fit")}
        className="inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-secondary hover:bg-ink/[0.06] hover:text-ink"
      >
        <Maximize2 size={12} aria-hidden="true" />
      </button>
    </div>
  );

  const selectedDriven: Record<string, ParamDriven> = Object.fromEntries(
    (view.nodes.find((node) => node.id === selectedId)?.params ?? []).flatMap((param) => (param.driven ? [[param.name, param.driven]] : [])),
  );

  const api: CanvasApi = {
    bot,
    onBack,
    selectedId,
    selectedDef,
    selectedValues: (selectedNode?.properties ?? {}) as Record<string, ParamValue>,
    selectedDriven,
    canvas,
    zoomControls,
    runControls,
    labels,
    derived,
    field: (param, value, onChange, compact) => (
      <ParamControl param={param} value={value} onChange={onChange} compact={compact} />
    ),
    setParam,
    deselect: () => {
      canvasRef.current?.deselectAllNodes();
      setSelectedId(null);
    },
    removeSelected,
    addFromLibrary,
    reset,
  };

  useEffect(() => {
    publishCanvasApi(api);
  }, [api]);

  useEffect(() => () => publishCanvasApi(null), []);

  const layout = <LayoutA api={api} />;

  return createPortal(
    <div
      ref={shellRef}
      id="bot-canvas"
      data-canvas-workspace
      style={{ left: inset, right: panelInset }}
      className="fixed inset-y-0 right-0 z-[70] flex animate-workspace-in flex-col bg-app text-ink motion-reduce:animate-none"
    >
      {layout}
    </div>,
    document.body,
  );
}

export type { LinkView, NodeView, ParamView, PortView, Theme, ViewState, WireDrag };
