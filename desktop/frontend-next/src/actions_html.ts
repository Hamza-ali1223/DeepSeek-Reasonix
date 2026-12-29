import type { UIAction } from "./actions";

// The live HTML canvas board: the Appearance toggle that picks where a canvas
// is drawn, and the controls its own header carries. Held out of actions.ts
// because that registry has a line ceiling it had already reached.
export const HTML_ACTIONS: UIAction[] = [
  { id: "appearance.html-mode", kind: "view", target: "none", proof: "interaction" },
  { id: "appearance.html-auto-cdn", kind: "view", target: "none", proof: "interaction" },
  { id: "html.open-side-pane", kind: "navigation", target: "entity", proof: "interaction" },
  { id: "html.expand", kind: "view", target: "none", proof: "interaction" },
  { id: "html.reload", kind: "view", target: "none", proof: "interaction" },
  { id: "html.copy", kind: "view", target: "none", proof: "interaction" },
  { id: "html.save", kind: "view", target: "none", proof: "interaction" },
  { id: "html.source", kind: "view", target: "none", proof: "interaction" },
  { id: "html.allow-cdn", kind: "view", target: "none", proof: "interaction" },
];
