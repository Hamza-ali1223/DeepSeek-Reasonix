import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAX, search, stepped, type FindMode, type FindScope, type Hit } from "../state/find";
import { useShowsReceipt } from "../state/foldpref";
import type { ReceiptPref } from "../state/prefs";
import type { Item } from "../state/session";

const NO_HITS: Hit[] = [];

export interface Finding {
  open: boolean;
  query: string;
  index: number;
  focus: number;
  total: number;
  capped: boolean;
  // n moves on every step, so landing on the same occurrence twice is asked for.
  at: { id: string; nth: number; n: number; mode: FindMode } | null;
  ask: (query: string) => void;
  step: (by: 1 | -1) => void;
  close: () => void;
  /** How the query is read. Off is the plain substring search. */
  regex: boolean;
  caseSensitive: boolean;
  scope: FindScope;
  setMode: (mode: Partial<FindMode>) => void;
}

const LIVE_FIND_THROTTLE_MS = 250;

/** The find bar's whole state. pulse is the window asking; only the pane that
 *  has focus answers it, so one chord does not open a bar in every session. */
export function useFind(items: Item[], pulse: number, active: boolean, onOpen: () => void, togglePulse = 0, pref?: ReceiptPref, running = false): Finding {
  const [held, setHeld] = useState<{ q: string; i: number; focus: number; re?: boolean; cs?: boolean; sc?: FindScope } | null>(null);
  const receipts = useShowsReceipt(pref);
  const [committedItems, setCommittedItems] = useState(items);
  const throttling = running && held !== null && held.q !== "";
  const lastHeld = useRef(held);
  const latestItems = useRef(items);
  // Query/mode edits search immediately; live streaming tokens throttle re-indexing.
  const immediate = !throttling || lastHeld.current !== held;
  const timerRef = useRef<number | null>(null);
  useEffect(() => {
    latestItems.current = items;
    lastHeld.current = held;
    if (!throttling) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    if (immediate) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (committedItems !== items) setCommittedItems(items);
      return;
    }
    if (committedItems === items) return;
    if (timerRef.current === null) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setCommittedItems(latestItems.current);
      }, LIVE_FIND_THROTTLE_MS);
    }
  }, [items, held, throttling, immediate, committedItems]);
  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);
  const searchItems = immediate ? items : committedItems;
  const hits = useMemo(
    () => (held ? search(searchItems, held.q, { regex: held.re, caseSensitive: held.cs, scope: held.sc, receipts }) : NO_HITS),
    [searchItems, held, receipts],
  );
  const i = held ? Math.min(held.i, hits.length - 1) : -1;
  const at = i >= 0 ? hits[i] : null;
  // Hits come in reading order, so a row's occurrences sit together.
  let nth = 0;
  while (at && i - nth > 0 && hits[i - nth - 1].id === at.id) nth++;

  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (at) setNonce((n) => n + 1);
  }, [at?.id, at?.at]);

  const seen = useRef(0);
  useEffect(() => {
    if (pulse === seen.current) return;
    seen.current = pulse;
    if (!pulse || !active) return;
    onOpen();
    setHeld((was) => (was ? { ...was, focus: was.focus + 1 } : { q: "", i: 0, focus: 1 }));
  }, [pulse, active, onOpen]);

  // The title bar button is a switch: the same press that opens the bar closes it.
  const seenToggle = useRef(0);
  useEffect(() => {
    if (togglePulse === seenToggle.current) return;
    seenToggle.current = togglePulse;
    if (!togglePulse || !active) return;
    if (held) {
      setHeld(null);
      return;
    }
    onOpen();
    setHeld({ q: "", i: 0, focus: 1 });
  }, [togglePulse, active, held, onOpen]);

  const total = hits.length;
  const ask = useCallback((q: string) => setHeld((was) => ({ q, i: 0, focus: was?.focus ?? 0 })), []);
  const step = useCallback((by: 1 | -1) => setHeld((was) => (was ? { ...was, i: stepped(was.i, total, by) } : was)), [total]);
  const close = useCallback(() => setHeld(null), []);
  // Changing how the query is read restarts from the first hit: the old index
  // counted hits the new reading may no longer have.
  const setMode = useCallback(
    (mode: Partial<FindMode>) => setHeld((was) => (was ? { ...was, ...(mode.regex !== undefined ? { re: mode.regex } : {}), ...(mode.caseSensitive !== undefined ? { cs: mode.caseSensitive } : {}), ...(mode.scope !== undefined ? { sc: mode.scope } : {}), i: 0 } : was)),
    [],
  );

  const atHit = useMemo(
    () => (at ? { id: at.id, nth, n: nonce, mode: { regex: held?.re ?? false, caseSensitive: held?.cs ?? false, scope: held?.sc ?? "all" } } : null),
    [at?.id, nth, nonce, held?.re, held?.cs, held?.sc],
  );

  const open = held !== null;
  const query = held?.q ?? "";
  const index = held?.i ?? 0;
  const focus = held?.focus ?? 0;
  const capped = total >= MAX;
  const regex = held?.re ?? false;
  const caseSensitive = held?.cs ?? false;
  const scope = held?.sc ?? "all";

  return useMemo(
    () => ({ open, query, index, focus, total, capped, at: atHit, ask, step, close, regex, caseSensitive, scope, setMode }),
    [open, query, index, focus, total, capped, atHit, ask, step, close, regex, caseSensitive, scope, setMode],
  );
}
