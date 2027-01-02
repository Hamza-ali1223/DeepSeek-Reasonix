import { memo, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { ToolDeliveryEstimate, ToolDeliveryEstimates, ToolDeliveryMode } from "../port/port";
import { Picker } from "./Menu";
import { StudioIcon } from "./StudioIcon";

function DeliveryIcon({ mode }: { mode: ToolDeliveryMode }) {
  if (mode === "full") {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
        <rect x="9" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
        <rect x="2" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
        <rect x="9" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  }
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 2.2 14 5.5 8 8.8 2 5.5 8 2.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M2.5 9.2 8 12.3 13.5 9.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function formatEstimate(est?: ToolDeliveryEstimate): string | undefined {
  if (!est || est.totalTokens <= 0) return undefined;
  const tok = est.totalTokens >= 1000 ? `~${(est.totalTokens / 1000).toFixed(1)}k` : `~${est.totalTokens}`;
  return est.toolCount > 0 ? `${tok} tok · ${est.toolCount}` : `${tok} tok`;
}

export const ToolDeliveryPicker = memo(function ToolDeliveryPicker({ mode, locked, ready = true, sessionKey, estimates, pending, onPick }: {
  mode: ToolDeliveryMode;
  locked: boolean;
  ready?: boolean;
  sessionKey?: string;
  estimates?: ToolDeliveryEstimates;
  pending?: boolean;
  onPick: (mode: ToolDeliveryMode) => void;
}) {
  // Obey mount-is-not-motion: only animate the label collapse when the same
  // already-ready unlocked session transitions to locked on Turn 1, never on
  // initial status hydration or when switching to a locked resumed session.
  const prev = useRef({ ready, sessionKey, locked });
  const [animateCollapse, setAnimateCollapse] = useState(false);

  useEffect(() => {
    const sameSession = prev.current.sessionKey === sessionKey;
    if (prev.current.ready && ready && sameSession && !prev.current.locked && locked) {
      setAnimateCollapse(true);
    } else if (!locked || !sameSession || !prev.current.ready) {
      setAnimateCollapse(false);
    }
    prev.current = { ready, sessionKey, locked };
  }, [ready, sessionKey, locked]);

  const shortLabel = mode === "full" ? t("composer.tool_delivery_full") : t("composer.tool_delivery_minimal");

  if (locked) {
    const tip = t("composer.tool_delivery_locked_tooltip", { mode: shortLabel });
    return (
      <div className="delivery-control" data-locked="">
        <span
          className="mode plain delivery-picker"
          data-action="tool.delivery"
          data-locked=""
          data-mode={mode}
          data-animating={animateCollapse ? "" : undefined}
          tabIndex={0}
          aria-label={tip}
          title={tip}
        >
          <DeliveryIcon mode={mode} />
          <span className="delivery-label-wrap" aria-hidden="true">
            <span className="delivery-label">{shortLabel}</span>
          </span>
        </span>
      </div>
    );
  }

  return (
    <div className="delivery-control">
      <Picker
        className="mode plain delivery-picker"
        triggerAction="tool.delivery"
        data-action="tool.delivery"
        place="bottom"
        title={t("composer.tool_delivery")}
        menuClassName="composer-menu delivery-menu"
        current={mode}
        pending={pending}
        items={[
          { value: "__head", label: t("composer.tool_delivery"), right: t("composer.tool_delivery_turn1_sys_tools"), header: true },
          {
            value: "minimal",
            label: t("composer.tool_delivery_minimal_title"),
            desc: t("composer.tool_delivery_minimal_desc"),
            right: formatEstimate(estimates?.minimal),
          },
          {
            value: "full",
            label: t("composer.tool_delivery_full_title"),
            desc: t("composer.tool_delivery_full_desc"),
            right: formatEstimate(estimates?.full),
          },
          { value: "__foot", label: t("composer.tool_delivery_lock_note"), header: true, foot: true },
        ]}
        onPick={(v) => {
          if (v === "minimal" || v === "full") onPick(v);
        }}
        label={
          <>
            <DeliveryIcon mode={mode} />
            <span className="delivery-label-wrap">
              <span className="delivery-label">{shortLabel}</span>
            </span>
            <StudioIcon name="down" />
          </>
        }
      />
    </div>
  );
});
