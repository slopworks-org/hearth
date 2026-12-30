import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "../api";
import { formatShortRuDate } from "../dateUtils";
import {
  formatFieldSummaryValue,
  getNumberStep,
  readBooleanValue,
  readImageAttachments,
  readStringValue,
} from "../fieldUtils";
import type {
  Collection,
  CollectionItem,
  CollectionViewRecord,
  EvaluatedCollection,
  FieldDefinition,
  ScriptAction,
  User,
  ViewConfig,
  ViewLayout,
} from "../types";
import {
  applyViewFilters,
  applyViewGrouping,
  applyViewSort,
  cloneViewConfig,
  configsEqual,
  DEFAULT_VIEW_CONFIG,
  getBoardGroupableFields,
  isDefaultViewState,
} from "../viewUtils";
import {
  btnGhostCompact,
  btnPrimary,
  btnSecondary,
  btnSecondaryCompact,
  EmptyState,
  QuantityStepper,
  SectionHeader,
} from "./ui";
import { CollectionBoard } from "./views/CollectionBoard";
import { CollectionTable } from "./views/CollectionTable";
import {
  computeStepperNextValue,
  getBadgeClasses,
  readStepperDisplay,
  resolveVisibleFields,
} from "./views/viewHelpers";
import { ViewTabsBar } from "./views/ViewTabsBar";
import { ViewToolbar } from "./views/ViewToolbar";

interface CollectionViewProps {
  collection: Collection;
  allCollections: Collection[];
  items: CollectionItem[];
  itemsByCollection: Record<number, CollectionItem[]>;
  views: CollectionViewRecord[];
  activeViewId: number | null;
  evaluated?: EvaluatedCollection;
  activeUser: User;
  isAdmin: boolean;
  onSelectView: (viewId: number | null) => void;
  onViewsChanged: () => Promise<void>;
  onLayoutChange?: (layout: ViewLayout) => void;
  onOpenItem: (item: CollectionItem) => void;
  onCreateItem: () => void;
  onOpenSchema: () => void;
  onUpdateItem: (
    item: CollectionItem,
    patch: Record<string, unknown>,
  ) => Promise<void>;
  onRunAction: (action: ScriptAction) => Promise<void>;
}

function getAlertClasses(tone: "danger" | "warn" | "neutral"): string {
  if (tone === "danger") {
    return "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]";
  }
  if (tone === "warn") {
    return "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-ink)]";
  }
  return "border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink)]";
}

function buildDuplicateViewName(name: string): string {
  const suffix = " (копия)";
  const maxBase = 64 - suffix.length;
  const base = name.length > maxBase ? name.slice(0, maxBase).trimEnd() : name;
  return `${base}${suffix}`;
}

export function CollectionView({
  collection,
  allCollections,
  items,
  itemsByCollection,
  views,
  activeViewId,
  evaluated,
  isAdmin,
  onSelectView,
  onViewsChanged,
  onLayoutChange,
  onOpenItem,
  onCreateItem,
  onOpenSchema,
  onUpdateItem,
  onRunAction,
}: CollectionViewProps) {
  const activeView = useMemo(
    () =>
      activeViewId !== null
        ? (views.find((v) => v.id === activeViewId) ?? null)
        : null,
    [views, activeViewId],
  );

  const [layout, setLayout] = useState<ViewLayout>(
    () => activeView?.layout ?? "list",
  );
  const [config, setConfig] = useState<ViewConfig>(() =>
    activeView
      ? cloneViewConfig(activeView.config)
      : cloneViewConfig(DEFAULT_VIEW_CONFIG),
  );
  const [search, setSearch] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [viewBusy, setViewBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const viewSyncKey = activeView
    ? `${collection.id}:${activeView.id}:${activeView.layout}:${JSON.stringify(activeView.config)}`
    : `${collection.id}:all`;

  useEffect(() => {
    if (activeView) {
      setLayout(activeView.layout);
      setConfig(cloneViewConfig(activeView.config));
    } else {
      setLayout("list");
      setConfig(cloneViewConfig(DEFAULT_VIEW_CONFIG));
    }
    setCollapsedGroups(new Set());
    setActionError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed by stable viewSyncKey so item updates preserve unsaved view edits
  }, [viewSyncKey]);

  useEffect(() => {
    setSearch("");
    setBusyId(null);
    setActionError(null);
    setStatusNotice(null);
  }, [collection.id]);

  useEffect(() => {
    onLayoutChange?.(layout);
  }, [layout, onLayoutChange]);

  const relationContext = useMemo(
    () => ({ allCollections, itemsByCollection }),
    [allCollections, itemsByCollection],
  );

  const hasAttentionItems = useMemo(() => {
    if (!evaluated) return false;
    return items.some((item) => {
      const badge = evaluated.rowBadges[item.id];
      return badge?.tone === "danger" || badge?.tone === "warn";
    });
  }, [items, evaluated]);

  const effectiveConfig = useMemo<ViewConfig>(() => {
    if (hasAttentionItems || !config.attentionOnly) return config;
    return { ...config, attentionOnly: false };
  }, [config, hasAttentionItems]);

  const visibleFields = useMemo(
    () => resolveVisibleFields(collection, config.visibleFields),
    [collection, config.visibleFields],
  );

  const toggleBoolField = useMemo(
    () => visibleFields.find((f) => f.type === "boolean"),
    [visibleFields],
  );
  const stepperField = useMemo(
    () => visibleFields.find((f) => f.type === "number" && f.stepper),
    [visibleFields],
  );
  const dateField = useMemo(
    () => visibleFields.find((f) => f.type === "date"),
    [visibleFields],
  );
  const imageField = useMemo(
    () => visibleFields.find((f) => f.type === "image"),
    [visibleFields],
  );

  const summaryFields = useMemo(() => {
    const remaining = visibleFields.filter(
      (f) =>
        f.key !== toggleBoolField?.key &&
        f.key !== stepperField?.key &&
        f.key !== dateField?.key &&
        f.key !== imageField?.key,
    );
    return config.visibleFields === null ? remaining.slice(0, 4) : remaining;
  }, [
    visibleFields,
    toggleBoolField,
    stepperField,
    dateField,
    imageField,
    config.visibleFields,
  ]);

  const filteredItems = useMemo(
    () =>
      applyViewFilters(
        items,
        collection,
        effectiveConfig,
        relationContext,
        evaluated,
        search,
      ),
    [items, collection, effectiveConfig, relationContext, evaluated, search],
  );

  const sortedItems = useMemo(
    () =>
      applyViewSort(
        filteredItems,
        collection,
        effectiveConfig,
        relationContext,
        evaluated,
      ),
    [filteredItems, collection, effectiveConfig, relationContext, evaluated],
  );

  const boardGroupableFields = useMemo(
    () => getBoardGroupableFields(collection),
    [collection],
  );

  const effectiveBoardGroupField = useMemo(() => {
    if (config.groupBy) {
      const matched = boardGroupableFields.find(
        (f) => f.key === config.groupBy,
      );
      if (matched) return matched;
    }
    return boardGroupableFields[0] ?? null;
  }, [boardGroupableFields, config.groupBy]);

  const groupedItems = useMemo(() => {
    if (layout === "board" || !config.groupBy) return null;
    return applyViewGrouping(
      sortedItems,
      collection,
      config.groupBy,
      relationContext,
    );
  }, [layout, config.groupBy, sortedItems, collection, relationContext]);

  const sortedById = useMemo(() => {
    const map = new Map<number, CollectionItem>();
    for (const item of sortedItems) map.set(item.id, item);
    return map;
  }, [sortedItems]);

  const sectionsToRender = useMemo(() => {
    if (
      layout !== "list" ||
      config.groupBy !== null ||
      !evaluated?.sections ||
      evaluated.sections.length === 0
    ) {
      return null;
    }
    return evaluated.sections
      .map((sec) => ({
        title: sec.title,
        items: sec.itemIds
          .map((id) => sortedById.get(id))
          .filter((entry): entry is CollectionItem => Boolean(entry)),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [layout, config.groupBy, evaluated?.sections, sortedById]);

  const visibleCount = sectionsToRender
    ? sectionsToRender.reduce((acc, sec) => acc + sec.items.length, 0)
    : sortedItems.length;

  const isDefault = useMemo(
    () => isDefaultViewState(layout, config),
    [layout, config],
  );

  const isDirty = useMemo(
    () =>
      activeView !== null &&
      (layout !== activeView.layout ||
        !configsEqual(config, activeView.config)),
    [activeView, layout, config],
  );

  const hasActiveFilters =
    search.trim().length > 0 ||
    config.filters.length > 0 ||
    Boolean(hasAttentionItems && config.attentionOnly);

  const showToolbar = items.length > 0 || !isDefault || activeView !== null;

  const handleToggleGroup = useCallback((groupKey: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) {
        next.delete(groupKey);
      } else {
        next.add(groupKey);
      }
      return next;
    });
  }, []);

  const handleToggleSort = useCallback((fieldKey: string) => {
    setConfig((prev) => {
      if (prev.sortBy !== fieldKey) {
        return { ...prev, sortBy: fieldKey, sortDir: "asc" };
      }
      if (prev.sortDir === "asc") {
        return { ...prev, sortDir: "desc" };
      }
      return { ...prev, sortBy: null, sortDir: "asc" };
    });
  }, []);

  const handleCreateView = async (name: string) => {
    setViewBusy(true);
    setActionError(null);
    try {
      const created = await api.createView(collection.id, {
        name,
        layout,
        config,
      });
      await onViewsChanged();
      onSelectView(created.id);
    } finally {
      setViewBusy(false);
    }
  };

  const handleSaveActiveView = async () => {
    if (!activeView || viewBusy) return;
    setViewBusy(true);
    setActionError(null);
    try {
      await api.updateView(collection.id, activeView.id, {
        layout,
        config,
      });
      await onViewsChanged();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Не удалось сохранить представление.",
      );
    } finally {
      setViewBusy(false);
    }
  };

  const handleResetView = () => {
    if (activeView) {
      setLayout(activeView.layout);
      setConfig(cloneViewConfig(activeView.config));
    } else {
      setLayout("list");
      setConfig(cloneViewConfig(DEFAULT_VIEW_CONFIG));
    }
    setSearch("");
  };

  const handleRenameView = async (
    view: CollectionViewRecord,
    nextName: string,
  ) => {
    setViewBusy(true);
    setActionError(null);
    try {
      await api.updateView(collection.id, view.id, { name: nextName });
      await onViewsChanged();
    } finally {
      setViewBusy(false);
    }
  };

  const handleDuplicateView = async (view: CollectionViewRecord) => {
    setViewBusy(true);
    setActionError(null);
    try {
      const created = await api.createView(collection.id, {
        name: buildDuplicateViewName(view.name),
        layout,
        config,
      });
      await onViewsChanged();
      onSelectView(created.id);
    } finally {
      setViewBusy(false);
    }
  };

  const handleDeleteView = async (view: CollectionViewRecord) => {
    setViewBusy(true);
    setActionError(null);
    try {
      await api.deleteView(collection.id, view.id);
      onSelectView(null);
      await onViewsChanged();
    } finally {
      setViewBusy(false);
    }
  };

  const handleToggleBoolField = async (
    item: CollectionItem,
    field: FieldDefinition,
    nextVal: boolean,
  ) => {
    setActionError(null);
    try {
      await onUpdateItem(item, { [field.key]: nextVal });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Не удалось обновить запись.",
      );
    }
  };

  const handleAdjustStepperField = async (
    item: CollectionItem,
    field: FieldDefinition,
    delta: number,
  ) => {
    setActionError(null);
    try {
      const nextFieldValue = computeStepperNextValue(
        field,
        item.values[field.key],
        delta,
      );
      await onUpdateItem(item, { [field.key]: nextFieldValue });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Не удалось изменить значение.",
      );
    }
  };

  const handleMoveItemToGroup = async (
    item: CollectionItem,
    field: FieldDefinition,
    nextValue: unknown,
  ) => {
    setActionError(null);
    try {
      await onUpdateItem(item, { [field.key]: nextValue });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Не удалось переместить запись.",
      );
    }
  };

  const handleRunActionClick = async (key: string, action: ScriptAction) => {
    if (busyId) return;
    setBusyId(key);
    setActionError(null);
    setStatusNotice(null);
    try {
      await onRunAction(action);
      if (action.logMessage) {
        setStatusNotice(action.logMessage);
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Не удалось выполнить действие.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const renderItemRow = (item: CollectionItem) => {
    const isChecked = toggleBoolField
      ? readBooleanValue(item.values[toggleBoolField.key])
      : false;

    const summaryParts = summaryFields
      .map((field) => {
        const value = formatFieldSummaryValue(
          field,
          item.values[field.key],
          relationContext,
        );
        if (!value) return null;
        return { key: field.key, value };
      })
      .filter(
        (entry): entry is { key: string; value: string } => entry !== null,
      );

    const rowBadge = evaluated?.rowBadges[item.id];
    const rowAction = evaluated?.rowActions[item.id];
    const rowPhotos = imageField
      ? readImageAttachments(item.values[imageField.key])
      : [];
    const firstPhoto = rowPhotos[0] ?? null;

    const rawDate = dateField
      ? readStringValue(item.values[dateField.key]).trim()
      : "";
    const formattedDate =
      !rowBadge && rawDate ? formatShortRuDate(rawDate) : null;

    const stepperDisplay = stepperField
      ? readStepperDisplay(stepperField, item.values[stepperField.key])
      : null;

    const hasTrailing = Boolean(
      firstPhoto || rowBadge || formattedDate || stepperDisplay || rowAction,
    );

    return (
      <li
        key={item.id}
        className="relative flex items-center gap-3 py-3 transition-colors duration-150 hover:bg-[var(--bg-subtle)]"
      >
        {toggleBoolField && (
          <button
            type="button"
            role="checkbox"
            aria-checked={isChecked}
            aria-label={`${toggleBoolField.label}: ${item.name}`}
            onClick={() =>
              void handleToggleBoolField(item, toggleBoolField, !isChecked)
            }
            className={`relative z-10 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 ${
              isChecked
                ? "border-[var(--primary-bg)] bg-[var(--primary-bg)] text-[var(--primary-ink)]"
                : "border-[var(--border-strong)] bg-[var(--bg)] hover:border-[var(--ink-muted)]"
            }`}
          >
            {isChecked && <Check className="h-3 w-3" aria-hidden="true" />}
          </button>
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0 flex-1 space-y-0.5">
            <button
              type="button"
              onClick={() => onOpenItem(item)}
              className={`max-w-full truncate text-left text-[14px] font-medium after:absolute after:inset-0 after:content-[''] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 ${
                isChecked
                  ? "text-[var(--ink-muted)] line-through"
                  : "text-[var(--ink)]"
              }`}
            >
              {item.name}
            </button>

            {summaryParts.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] text-[var(--ink-muted)]">
                {summaryParts.map((part) => (
                  <span key={part.key} className="max-w-[260px] truncate">
                    {part.value}
                  </span>
                ))}
              </div>
            )}
          </div>

          {hasTrailing && (
            <div className="flex shrink-0 flex-wrap items-center gap-3 sm:flex-nowrap">
              {firstPhoto && (
                <img
                  src={firstPhoto.url}
                  alt={firstPhoto.filename}
                  loading="lazy"
                  className="h-9 w-9 shrink-0 rounded border border-[var(--border)] object-cover"
                />
              )}

              {rowBadge ? (
                <span
                  className={`inline-flex h-6 items-center rounded-md px-2 text-xs font-medium tabular-nums whitespace-nowrap ${getBadgeClasses(
                    rowBadge.tone,
                  )}`}
                >
                  {rowBadge.label}
                </span>
              ) : formattedDate ? (
                <span className="text-[13px] tabular-nums whitespace-nowrap text-[var(--ink-muted)]">
                  {formattedDate}
                </span>
              ) : null}

              {stepperDisplay && stepperField && (
                <div className="relative z-10">
                  <QuantityStepper
                    itemName={item.name}
                    quantity={stepperDisplay.value}
                    unit={stepperDisplay.unit}
                    step={getNumberStep(stepperDisplay.unit, stepperField.step)}
                    onChange={(delta) =>
                      void handleAdjustStepperField(item, stepperField, delta)
                    }
                  />
                </div>
              )}

              {rowAction && (
                <button
                  type="button"
                  disabled={busyId === `row-${item.id}`}
                  onClick={() =>
                    void handleRunActionClick(`row-${item.id}`, rowAction)
                  }
                  className={`${btnSecondaryCompact} relative z-10`}
                >
                  {busyId === `row-${item.id}`
                    ? "Выполнение…"
                    : rowAction.label}
                </button>
              )}
            </div>
          )}
        </div>

        <ChevronRight
          className="h-4 w-4 shrink-0 text-[var(--ink-muted)]"
          aria-hidden="true"
        />
      </li>
    );
  };

  const renderDataArea = () => {
    if (layout === "board" && !effectiveBoardGroupField) {
      return (
        <CollectionBoard
          collection={collection}
          items={sortedItems}
          effectiveGroupField={null}
          visibleFields={visibleFields}
          relationContext={relationContext}
          {...(evaluated !== undefined ? { evaluated } : {})}
          isAdmin={isAdmin}
          busyId={busyId}
          onOpenSchema={onOpenSchema}
          onOpenItem={onOpenItem}
          onMoveItemToGroup={handleMoveItemToGroup}
          onToggleBool={handleToggleBoolField}
          onAdjustStepper={handleAdjustStepperField}
          onRunAction={handleRunActionClick}
        />
      );
    }

    if (items.length === 0) {
      return (
        <EmptyState message="Записей пока нет. Нажмите «Добавить», чтобы создать первую." />
      );
    }

    if (visibleCount === 0 && hasActiveFilters) {
      return (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] py-6">
          <p className="text-[13.5px] text-[var(--ink-muted)]">
            По фильтру ничего не найдено.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setConfig((prev) => ({
                ...prev,
                filters: [],
                attentionOnly: false,
              }));
            }}
            className={btnGhostCompact}
          >
            Сбросить фильтры
          </button>
        </div>
      );
    }

    if (layout === "table") {
      return (
        <CollectionTable
          items={sortedItems}
          groups={groupedItems}
          visibleFields={visibleFields}
          relationContext={relationContext}
          {...(evaluated !== undefined ? { evaluated } : {})}
          sortBy={config.sortBy}
          sortDir={config.sortDir}
          busyId={busyId}
          collapsedGroups={collapsedGroups}
          onToggleGroup={handleToggleGroup}
          onToggleSort={handleToggleSort}
          onOpenItem={onOpenItem}
          onToggleBool={handleToggleBoolField}
          onAdjustStepper={handleAdjustStepperField}
          onRunAction={handleRunActionClick}
        />
      );
    }

    if (layout === "board") {
      return (
        <CollectionBoard
          collection={collection}
          items={sortedItems}
          effectiveGroupField={effectiveBoardGroupField}
          visibleFields={visibleFields}
          relationContext={relationContext}
          {...(evaluated !== undefined ? { evaluated } : {})}
          isAdmin={isAdmin}
          busyId={busyId}
          onOpenSchema={onOpenSchema}
          onOpenItem={onOpenItem}
          onMoveItemToGroup={handleMoveItemToGroup}
          onToggleBool={handleToggleBoolField}
          onAdjustStepper={handleAdjustStepperField}
          onRunAction={handleRunActionClick}
        />
      );
    }

    if (groupedItems) {
      return (
        <div className="space-y-6">
          {groupedItems.map((group) => {
            const collapsed = collapsedGroups.has(group.key);
            return (
              <section key={group.key} className="space-y-2.5">
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  onClick={() => handleToggleGroup(group.key)}
                  className="inline-flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink)] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  {collapsed ? (
                    <ChevronRight
                      className="h-4 w-4 text-[var(--ink-muted)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronDown
                      className="h-4 w-4 text-[var(--ink-muted)]"
                      aria-hidden="true"
                    />
                  )}
                  <span>{group.title}</span>
                  <span className="text-xs font-normal tabular-nums text-[var(--ink-muted)]">
                    {group.items.length}
                  </span>
                </button>

                {!collapsed && (
                  <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                    {group.items.map((item) => renderItemRow(item))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      );
    }

    if (sectionsToRender) {
      return (
        <div className="space-y-6">
          {sectionsToRender.map((section) => (
            <section key={section.title} className="space-y-3">
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                {section.title}
              </h2>
              <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {section.items.map((item) => renderItemRow(item))}
              </ul>
            </section>
          ))}
        </div>
      );
    }

    return (
      <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {sortedItems.map((item) => renderItemRow(item))}
      </ul>
    );
  };

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <SectionHeader
          title={collection.name}
          action={
            <div className="flex items-center gap-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={onOpenSchema}
                  className={btnSecondary}
                >
                  <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                  <span>Настроить</span>
                </button>
              )}
              <button
                type="button"
                onClick={onCreateItem}
                className={btnPrimary}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Добавить</span>
              </button>
            </div>
          }
        />

        {actionError && (
          <p role="alert" className="text-[13px] text-[var(--danger-ink)]">
            {actionError}
          </p>
        )}

        {statusNotice && (
          <p role="status" className="text-[13px] text-[var(--ink-muted)]">
            {statusNotice}
          </p>
        )}

        {evaluated && evaluated.scriptErrors.length > 0 && (
          <div className="space-y-2">
            {evaluated.scriptErrors.map((err) => (
              <div
                key={err.scriptId}
                role="alert"
                className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--danger-ink)]"
              >
                <span className="font-medium">{err.scriptName}: </span>
                <span>{err.error}</span>
              </div>
            ))}
          </div>
        )}

        {evaluated && evaluated.alerts.length > 0 && (
          <div className="space-y-2">
            {evaluated.alerts.map((alert, index) => (
              <div
                key={index}
                role="alert"
                className={`rounded-md border px-3.5 py-2.5 text-[13px] ${getAlertClasses(
                  alert.tone,
                )}`}
              >
                {alert.message}
              </div>
            ))}
          </div>
        )}
      </div>

      {evaluated && evaluated.widgets.length > 0 && (
        <section>
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {evaluated.widgets.map((widget) => (
              <li
                key={widget.id}
                className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span className="text-[14px] font-medium text-[var(--ink)]">
                      {widget.title}
                    </span>
                    {widget.subtitle && (
                      <span className="text-[12.5px] text-[var(--ink-muted)]">
                        {widget.subtitle}
                      </span>
                    )}
                  </div>
                  {widget.specs && widget.specs.length > 0 && (
                    <div className="flex flex-wrap gap-4 text-sm tabular-nums text-[var(--ink-muted)]">
                      {widget.specs.map((spec, idx) => (
                        <span key={idx}>{spec}</span>
                      ))}
                    </div>
                  )}
                  {widget.body && (
                    <p className="text-[12.5px] text-[var(--ink-muted)]">
                      {widget.body}
                    </p>
                  )}
                  {widget.items && widget.items.length > 0 && (
                    <p className="text-[13px] text-[var(--ink)]">
                      {widget.items.join(", ")}
                    </p>
                  )}
                  {widget.warnings && widget.warnings.length > 0 && (
                    <div className="space-y-0.5 pt-0.5 text-[12.5px] text-[var(--warning-ink)]">
                      {widget.warnings.map((w, idx) => (
                        <p key={idx}>{w}</p>
                      ))}
                    </div>
                  )}
                </div>

                {widget.action && (
                  <button
                    type="button"
                    disabled={busyId === widget.id}
                    onClick={() =>
                      void handleRunActionClick(widget.id, widget.action!)
                    }
                    className={btnSecondaryCompact}
                  >
                    {busyId === widget.id ? "Выполнение…" : widget.action.label}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="space-y-4">
        <ViewTabsBar
          views={views}
          activeViewId={activeView?.id ?? null}
          activeView={activeView}
          isDirty={isDirty}
          isDefault={isDefault}
          busy={viewBusy}
          onSelectView={onSelectView}
          onCreateView={handleCreateView}
          onSaveActiveView={handleSaveActiveView}
          onResetView={handleResetView}
          onRenameView={handleRenameView}
          onDuplicateView={handleDuplicateView}
          onDeleteView={handleDeleteView}
        />

        {showToolbar && (
          <ViewToolbar
            collection={collection}
            allCollections={allCollections}
            itemsByCollection={itemsByCollection}
            search={search}
            onSearchChange={setSearch}
            layout={layout}
            onLayoutChange={setLayout}
            config={config}
            onConfigChange={setConfig}
            hasAttentionItems={hasAttentionItems}
            effectiveBoardGroupField={effectiveBoardGroupField}
          />
        )}

        {renderDataArea()}
      </div>
    </div>
  );
}
