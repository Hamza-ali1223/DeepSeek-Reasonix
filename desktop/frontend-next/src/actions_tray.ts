import type { UIAction } from "./actions";

export const TRAY_ACTIONS: UIAction[] = [
  { id: "chrome.shortcuts", kind: "view", target: "none", proof: "interaction" },
  { id: "composer.expand", kind: "view", target: "none", proof: "interaction" },
  { id: "composer.quote-jump", kind: "navigation", target: "none", proof: "interaction" },
  { id: "composer.quote-pin", kind: "view", target: "none", proof: "interaction" },
  { id: "composer.quote-edit", kind: "view", target: "none", proof: "interaction" },
  { id: "composer.quote-insert", kind: "view", target: "none", proof: "interaction" },
  { id: "composer.quote-remove", kind: "view", target: "none", proof: "interaction" },
  { id: "composer.quote-note", kind: "view", target: "none", proof: "interaction" },
  { id: "composer.quote-body", kind: "view", target: "none", proof: "interaction" },
];
