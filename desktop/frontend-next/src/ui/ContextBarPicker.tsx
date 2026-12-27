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
};

const sample = (look: ContextBar) => <span className="ctxsample"><ContextGauge look={look} reading={SAMPLE_READING} folds={SAMPLE_FOLDS} /></span>;

export function ContextBarPicker() {
  const look = useContextBar();
  const name = t(NAMES[look]);
  return (
    <Picker
      className="spill ctxpick"
      menuClassName="ctxpick-menu"
      place="top"
      align="end"
      ariaLabel={`${t("look.context_bar")}: ${name}`}
      label={<>{sample(look)}<span>{name}</span><StudioIcon name="chevron" /></>}
      items={CONTEXT_BARS.map((id) => ({ value: id, label: t(NAMES[id]), art: sample(id) }))}
      current={look}
      onPick={(id) => setContextBar(id as ContextBar)}
      data-action="appearance.context-bar"
    />
  );
}
