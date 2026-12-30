import { useState } from "react";
import { t } from "../i18n";
import { CONTEXT_BARS, setContextBar, useContextBar, type ContextBar } from "../state/context_bar";
import { ContextGauge, SAMPLE_FOLDS, SAMPLE_READING } from "./ContextGauge";
import { Picker } from "./Menu";
import { StudioIcon } from "./StudioIcon";

const NAMES: Record<ContextBar, string> = {
  folds: "look.context_bar_folds",
  ruler: "look.context_bar_ruler",
  "folded-ruler": "look.context_bar_folded_ruler",
  "coloured-ruler": "look.context_bar_coloured_ruler",
  layers: "look.context_bar_layers",
  sheets: "look.context_bar_sheets",
  lines: "look.context_bar_lines",
  beads: "look.context_bar_beads",
  corner: "look.context_bar_corner",
  circle: "look.context_bar_circle",
  tape: "look.context_bar_tape",
  nib: "look.context_bar_nib",
  dominoes: "look.context_bar_dominoes",
  stitches: "look.context_bar_stitches",
  spring: "look.context_bar_spring",
  "spirit-level": "look.context_bar_spirit_level",
  "smoked-glass": "look.context_bar_smoked_glass",
};

const DESCS: Record<ContextBar, string> = {
  folds: "look.context_bar_folds_desc",
  ruler: "look.context_bar_ruler_desc",
  "folded-ruler": "look.context_bar_folded_ruler_desc",
  "coloured-ruler": "look.context_bar_coloured_ruler_desc",
  layers: "look.context_bar_layers_desc",
  sheets: "look.context_bar_sheets_desc",
  lines: "look.context_bar_lines_desc",
  beads: "look.context_bar_beads_desc",
  corner: "look.context_bar_corner_desc",
  circle: "look.context_bar_circle_desc",
  tape: "look.context_bar_tape_desc",
  nib: "look.context_bar_nib_desc",
  dominoes: "look.context_bar_dominoes_desc",
  stitches: "look.context_bar_stitches_desc",
  spring: "look.context_bar_spring_desc",
  "spirit-level": "look.context_bar_spirit_level_desc",
  "smoked-glass": "look.context_bar_smoked_glass_desc",
};

const sample = (look: ContextBar) => <span className="ctxsample"><ContextGauge look={look} reading={SAMPLE_READING} folds={SAMPLE_FOLDS} /></span>;

export function ContextBarPicker() {
  const look = useContextBar();
  const [hovered, setHovered] = useState<ContextBar | undefined>(undefined);
  const name = t(NAMES[look]);
  const shown = hovered ?? look;
  return (
    <Picker
      className="spill ctxpick"
      menuClassName="ctxpick-menu"
      place="top"
      align="end"
      filterFrom={25}
      title={t(DESCS[look])}
      ariaLabel={`${t("look.context_bar")}: ${name}`}
      label={<>{sample(look)}<span>{name}</span><StudioIcon name="chevron" /></>}
      items={CONTEXT_BARS.map((id) => ({ value: id, label: t(NAMES[id]), title: t(DESCS[id]), art: sample(id) }))}
      current={look}
      onHighlight={(id) => setHovered(id as ContextBar | undefined)}
      footer={<div className="ctxpick-desc" aria-live="polite">{t(DESCS[shown])}</div>}
      onPick={(id) => setContextBar(id as ContextBar)}
      data-action="appearance.context-bar"
    />
  );
}
