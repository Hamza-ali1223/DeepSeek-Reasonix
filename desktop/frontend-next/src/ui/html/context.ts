import { createContext } from "react";
import type { HtmlCanvasCall } from "./spec";

export interface HtmlCanvasHostContext {
  workspaceTrusted: boolean;
  openInSidePane?: (call: HtmlCanvasCall) => void;
}

export const HtmlCanvasContext = createContext<HtmlCanvasHostContext>({
  workspaceTrusted: false,
});
