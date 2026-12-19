import { memo, useCallback, useMemo } from "react";
import { t } from "../i18n";
import type { ModelEntry, SessionStatus } from "../port/port";
import { writeModelFilter } from "../state/modelfilter";
import { EffortColumn } from "./EffortColumn";
import { Picker } from "./Menu";
import { ModelGroupChips } from "./ModelGroupChips";
import { StudioIcon } from "./StudioIcon";
import { effortMenu, effortReading, effortShort, effortsFor, forcesThinkingFor, routeEffortPick } from "./effort";
import type { ModelHealth } from "./modelhealth";
import { chosenGroups, groupHeadings, modelLabel, modelMenu, modelTooltip, narrowToGroups } from "./modelmenu";
import { hasVendorMark, VendorMark } from "./vendormarks";

interface Props {
  models: ModelEntry[];
  readings: ModelHealth;
  providerOrder: readonly string[];
  modelGroups: readonly string[];
  status: SessionStatus | null;
  pending: boolean;
  onOpen: () => void;
  onSelectModel: (ref: string) => void;
  onSelectEffort: (level: string) => void;
  onSelectMode: (mode: string) => void;
  onSettings: (section?: string) => void;
}

export const ComposerModelPicker = memo(function ComposerModelPicker({
  models,
  readings,
  providerOrder,
  modelGroups,
  status,
  pending,
  onOpen,
  onSelectModel,
  onSelectEffort,
  onSelectMode,
  onSettings,
}: Props) {
  const modelRef = status?.modelRef;
  const menuItems = useMemo(
    () => modelMenu(models, providerOrder, modelRef, readings),
    [models, providerOrder, modelRef, readings],
  );
  const chosenModelGroups = useMemo(
    () => chosenGroups(menuItems, modelGroups),
    [menuItems, modelGroups],
  );
  const narrowedItems = useMemo(
    () => narrowToGroups(menuItems, chosenModelGroups),
    [menuItems, chosenModelGroups],
  );
  const headings = useMemo(() => groupHeadings(menuItems), [menuItems]);
  const efforts = useMemo(() => effortsFor(models, modelRef), [models, modelRef]);
  const currentMark = useMemo(() => models.find((m) => m.ref === modelRef)?.mark, [models, modelRef]);
  const declared = efforts.length > 0;
  const forcedThinking = useMemo(() => forcesThinkingFor(models, modelRef), [models, modelRef]);
  const modelLb = useMemo(() => modelLabel(models, status), [models, status]);
  const title = useMemo(
    () => modelTooltip(models, modelRef, modelLb, status && declared ? effortReading(status.effort, status.modes) : undefined),
    [models, modelRef, modelLb, status, declared],
  );
  const stayOpen = useCallback((ref: string) => ref !== "__manage-models", []);
  const onPick = useCallback(
    (ref: string) => (ref === "__manage-models" ? onSettings("providers") : onSelectModel(ref)),
    [onSettings, onSelectModel],
  );
  const aside = useMemo(() => {
    if (!status) return undefined;
    return (close: () => void) => (
      <EffortColumn
        items={effortMenu(efforts, modelLb, "__effort-declare", status.modes, forcedThinking)}
        current={declared ? status.effort || "auto" : ""}
        onPick={(value) => {
          close();
          routeEffortPick(value, status.modes, {
            declare: () => onSettings("providers:effort-declare"),
            effort: onSelectEffort,
            mode: onSelectMode,
          });
        }}
      />
    );
  }, [status, efforts, modelLb, forcedThinking, declared, onSettings, onSelectEffort, onSelectMode]);

  return (
    <div className="studio-model-group">
      <Picker
        wrapClassName="studio-model-control"
        className="mode model-picker"
        data-action="model.select"
        sheet
        place="bottom"
        align="end"
        title={title}
        current={modelRef}
        items={narrowedItems}
        head={<ModelGroupChips headings={headings} chosen={chosenModelGroups} onChange={writeModelFilter} />}
        menuClassName="studio-model-menu composer-menu"
        searchAlways
        searchPlaceholder={t("composer.search_models_or_providers")}
        menuTitle={<><b>{t("composer.choose_model")}</b><small>{t("composer.for_future_tasks")}</small></>}
        onOpen={onOpen}
        pending={pending}
        asideClassName="studio-effort-menu"
        stayOpen={stayOpen}
        onPick={onPick}
        aside={aside}
        label={
          <>
            {hasVendorMark(currentMark) && <VendorMark slug={currentMark} size={14} />}
            <span className="nm">{modelLb}</span>
            {status && (
              <>
                <i className="studio-model-sep" aria-hidden="true" />
                <span className="studio-effort-reading">
                  <StudioIcon name="brain" />
                  {declared ? effortShort(status.effort, status.modes) : t("common.not_declared")}
                </span>
              </>
            )}
            <StudioIcon name="down" />
          </>
        }
      />
    </div>
  );
});
