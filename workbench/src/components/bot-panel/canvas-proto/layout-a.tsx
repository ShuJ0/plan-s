import type { CanvasApi } from "./api";
import { CanvasHeadPill } from "./parts";

/** The canvas fills the conversation column: the bot's pill on top, the board under it, zoom in the corner. */
export function LayoutA({ api }: { api: CanvasApi }) {
  return (
    <div className="relative flex min-h-0 flex-1">
      {api.canvas}
      <div className="pointer-events-none absolute inset-x-0 top-2.5 z-10 flex justify-center px-4">
        <CanvasHeadPill api={api} />
      </div>
      <div className="pointer-events-none absolute right-2.5 top-2.5 z-10">{api.groupControls}</div>
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10">{api.zoomControls}</div>
    </div>
  );
}
