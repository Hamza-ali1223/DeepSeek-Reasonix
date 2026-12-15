import type { ExtensionViewNode } from "../../port/wire";
import { lazySurface } from "../surface/a2ui/lazy";

const LibraryView = lazySurface(() => import("../surface/a2ui/extension"));

export function qualifyExtensionAction(pluginId: string | undefined, actionId: string): string {
  const id = actionId.trim();
  if (!id) return "";
  return pluginId ? `/${pluginId}:${id}` : id;
}

export function ExtensionView({ body, pluginId, onAction }: { body: ExtensionViewNode[]; pluginId?: string; onAction?: (id: string) => void }) {
  const handle = onAction
    ? (id: string) => {
        const qualified = qualifyExtensionAction(pluginId, id);
        if (qualified) onAction(qualified);
      }
    : undefined;
  return <LibraryView body={body} onAction={handle} />;
}
