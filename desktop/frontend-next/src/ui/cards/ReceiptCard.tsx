import { useState, type CSSProperties } from "react";
import type { Receipt } from "../../port/wire";
import { t } from "../../i18n";
import { useReceiptState } from "../../state/foldpref";
import { Sym } from "../Sym";

// Literal t() calls keep every key visible to the catalogue gate.
function gapPhrase(kind: string): string {
  switch (kind) {
    case "unbacked_claim": return t("chat.receipt_gap_unbacked_claim");
    case "unproven_criterion": return t("chat.receipt_gap_unproven_criterion");
    case "missing_check": return t("chat.receipt_gap_missing_check");
    case "failed_verification": return t("chat.receipt_gap_failed_verification");
    case "stale_verification": return t("chat.receipt_gap_stale_verification");
    case "inconclusive_verification": return t("chat.receipt_gap_inconclusive_verification");
    case "unverified_change": return t("chat.receipt_gap_unverified_change");
    case "unreviewed_change": return t("chat.receipt_gap_unreviewed_change");
    case "declared_unverified": return t("chat.receipt_gap_declared_unverified");
    default: return kind;
  }
}

const MAX_GAPS = 5;

function evidence(r: Receipt): string[] {
  const out: string[] = [];
  if (r.changes?.length) out.push(t("chat.receipt_n_files", { n: r.changes.length }));
  for (const v of r.verifications ?? []) {
    if (v.passed && !v.stale && !v.inconclusive) out.push(v.command);
  }
  return out;
}

function Verified({ r }: { r: Receipt }) {
  const parts = evidence(r);
  return (
    <div className="rc-ok">
      <span className="rc-tick">✓</span>
      <span className="rc-t">{t("chat.receipt_verified")}</span>
      {parts.length > 0 && <span className="rc-src">{parts.join(" · ")}</span>}
    </div>
  );
}

export function ReceiptCard({ r }: { r: Receipt }) {
  const gaps = r.gaps ?? [];
  const declared = [...(r.unverified ?? []), ...(r.risks ?? [])];
  const clean = gaps.length === 0;

  if (clean && declared.length === 0) return <div className="rc"><Verified r={r} /></div>;

  const shown = gaps.slice(0, MAX_GAPS);
  const rest = gaps.length - shown.length;
  return (
    <div className="call" data-k="host" data-lvl={gaps.length > 0 ? "warn" : undefined}>
      <div className="g">
        <Sym icon="complete" />
        <span className="line" />
      </div>
      <div className="c">
        <div className="hl">
          <span className="nm">{t("chat.receipt_title")}</span>
          <span className="tag">{t("chat.receipt_host")}</span>
        </div>
        <div className="out">
          {clean && <Verified r={r} />}
          {shown.map((g, i) => (
            <div className="find" data-lvl="warn" key={`${g.kind}:${g.detail ?? i}`} style={{ "--i": i } as CSSProperties}>
              <span className="t">{gapPhrase(g.kind)}</span>
              {g.detail && <code className="gapd" title={g.detail}>{g.detail}</code>}
            </div>
          ))}
          {rest > 0 && <div className="rc-more">{t("chat.receipt_more_gaps", { n: rest })}</div>}
          {declared.length > 0 && (
            <>
              <div className="rc-hd">{t("chat.receipt_declared_header")}</div>
              {declared.map((d, i) => (
                <div className="find" key={d} style={{ "--i": gaps.length + i } as CSSProperties}>
                  <span className="t">{d}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// One-line stand-in when the card is hidden and the kernel graded the receipt.
export function ReceiptHint({ r, open, onToggle }: { r: Receipt; open: boolean; onToggle: () => void }) {
  if (!r.severity) return null;
  const warn = r.severity === "warn";
  const text = r.gaps?.length ? t("chat.receipt_hint_gaps") : t("chat.receipt_hint_declared");
  const label = `${warn ? t("chat.warning") : t("chat.notice")}：${text}`;
  return (
    <div className="rc" data-severity={r.severity}>
      <button
        type="button" className="rc-ok" data-action="chrome.receipt-line" aria-expanded={open} aria-label={label}
        title={open ? t("chat.receipt_collapse") : t("chat.receipt_expand")}
        onClick={onToggle}
      >
        <span className="rc-tick" style={{ "--rc-c": warn ? "var(--warn-ink)" : "var(--muted)" } as CSSProperties}>{warn ? "!" : "•"}</span>
        <span className="rc-t">{text}</span>
      </button>
    </div>
  );
}

export function ReceiptSlot({ r }: { r: Receipt }) {
  const state = useReceiptState();
  const shown = state === "on";
  const [open, setOpen] = useState(false);
  if (state === "unknown") return null;
  if (shown || open) return <><ReceiptCard r={r} />{!shown && <ReceiptHint r={r} open onToggle={() => setOpen(false)} />}</>;
  return <ReceiptHint r={r} open={false} onToggle={() => setOpen(true)} />;
}
