import type { Approval, Tool } from "../port/wire";
import { stepDone, type Item, type PlanStep, type TodoStatus } from "./session_types";

// The Tool name the kernel puts on a plan gate; `kind` says the same thing.
const PLAN_TOOL = "exit_plan_mode";

export const isPlanGate = (a: Approval) => a.kind === "plan" || a.tool === PLAN_TOOL;

/** The newest plan card, once started, is the plan the kernel's list belongs
 *  to. It keeps the last non-empty list reported, which outlives the pane's. */
export function stampPlan(items: Item[], plan: PlanStep[] | null): Item[] {
  if (!plan || plan.length === 0) return items;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.t !== "approval" || !isPlanGate(it.a)) continue;
    if (it.verdict !== "start") return items;
    const next = items.slice();
    next[i] = { ...it, steps: plan };
    return next;
  }
  return items;
}

// A plan that ran to the end is spent: struck through in the rail it reads as
// if the next turn already has one. One definition, because the kernel keeps a
// finished list and both ingest paths have to draw it the same.
export function livePlan(steps: PlanStep[]): PlanStep[] {
  return steps.length > 0 && steps.every(stepDone) ? [] : steps;
}

// todo_write carries the plan as its payload; the panel needs it as state, not
// as one more line that scrolls away.
// Returning null keeps the existing plan instead of overwriting it with junk.
export function parsePlan(tool: Tool): PlanStep[] | null {
  try {
    const v = JSON.parse(tool.args ?? "");
    const list = Array.isArray(v?.todos) ? v.todos : Array.isArray(v) ? v : null;
    if (!list) return null;
    return list.map(todoStep);
  } catch {
    return null;
  }
}

/** One row of the kernel's list, on either path it arrives by: a todo_write's
 *  arguments, or GET /todos. Status is carried, never flattened. */
export function todoStep(x: { content?: string; status?: string; activeForm?: string; level?: number; step_id?: string }): PlanStep {
  const status: TodoStatus = x.status === "completed" || x.status === "in_progress" ? x.status : "pending";
  const stepId = typeof x.step_id === "string" && x.step_id.trim() ? x.step_id.trim() : undefined;
  return { text: String(x.content ?? ""), status, activeForm: x.activeForm, level: x.level, ...(stepId ? { stepId } : {}) };
}
