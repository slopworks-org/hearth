import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { formatShortRuDate } from "../dateUtils";
import {
  findListDateField,
  findListImageField,
  findListStepperField,
  findListToggleBoolField,
  formatFieldSummaryValue,
  getNumberStep,
  hasUnitsField,
  readBooleanValue,
  readImageAttachments,
  readNumberUnitValue,
  readStringValue,
  roundNumber,
} from "../fieldUtils";
import type {
  Collection,
  CollectionItem,
  EvaluatedCollection,
  ScriptAction,
  ScriptBadge,
  User,
} from "../types";
import {
  btnGhostCompact,
  btnPrimary,
  btnSecondary,
  btnSecondaryCompact,
  EmptyState,
  inputClass,
  QuantityStepper,
  SectionHeader,
} from "./ui";

interface CollectionViewProps {
  collection: Collection;
  allCollections: Collection[];
  items: CollectionItem[];
  itemsByCollection: Record<number, CollectionItem[]>;
  evaluated?: EvaluatedCollection;
  activeUser: User;
  isAdmin: boolean;
  onOpenItem: (item: CollectionItem) => void;
  onCreateItem: () => void;
  onOpenSchema: () => void;
  onUpdateItem: (
    item: CollectionItem,
    patch: Record<string, unknown>,
  ) => Promise<void>;
  onRunAction: (action: ScriptAction) => Promise<void>;
}

function getBadgeClasses(tone: ScriptBadge["tone"]): string {
  if (tone === "danger") {
    return "border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]";
  }
  if (tone === "warn") {
    return "border border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-ink)]";
  }
  return "border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-muted)]";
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

export function CollectionView({
  collection,
  allCollections,
  items,
  itemsByCollection,
  evaluated,
  isAdmin,
  onOpenItem,
  onCreateItem,
  onOpenSchema,
  onUpdateItem,
  onRunAction,
}: CollectionViewProps) {
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "attention">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    setSearch("");
    setFilterMode("all");
    setBusyId(null);
    setActionError(null);
    setStatusNotice(null);
  }, [collection.id]);

  const toggleBoolField = findListToggleBoolField(collection);
  const stepperField = findListStepperField(collection);
  const dateField = findListDateField(collection);
  const imageField = findListImageField(collection);

  const summaryFields = useMemo(() => {
    return collection.fields
      .filter(
        (f) =>
          f.showInList &&
          f.key !== toggleBoolField?.key &&
          f.key !== stepperField?.key &&
          f.key !== dateField?.key &&
          f.key !== imageField?.key,
      )
      .slice(0, 4);
  }, [collection.fields, toggleBoolField, stepperField, dateField, imageField]);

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

  useEffect(() => {
    if (!hasAttentionItems && filterMode === "attention") {
      setFilterMode("all");
    }
  }, [hasAttentionItems, filterMode]);

  const filteredItems = useMemo(() => {
    const sortOrder = evaluated?.sortOrder;
    const base = [...items];
    if (sortOrder && sortOrder.length > 0) {
      const rank = new Map<number, number>();
      sortOrder.forEach((id, idx) => rank.set(id, idx));
      base.sort((a, b) => {
        const ra = rank.get(a.id);
        const rb = rank.get(b.id);
        if (ra !== undefined && rb !== undefined) return ra - rb;
        if (ra !== undefined) return -1;
        if (rb !== undefined) return 1;
        return a.name.localeCompare(b.name, "ru");
      });
    } else {
      base.sort((a, b) => a.name.localeCompare(b.name, "ru"));
    }

    const query = search.trim().toLowerCase();

    return base.filter((item) => {
      if (filterMode === "attention") {
        const badge = evaluated?.rowBadges[item.id];
        if (!badge || (badge.tone !== "danger" && badge.tone !== "warn")) {
          return false;
        }
      }
      if (!query) return true;
      if (item.name.toLowerCase().includes(query)) return true;
      if (dateField) {
        const rawDate = readStringValue(item.values[dateField.key]);
        if (
          rawDate &&
          formatShortRuDate(rawDate).toLowerCase().includes(query)
        ) {
          return true;
        }
      }
      return summaryFields.some((field) => {
        const formatted = formatFieldSummaryValue(
          field,
          item.values[field.key],
          relationContext,
        );
        return formatted ? formatted.toLowerCase().includes(query) : false;
      });
    });
  }, [
    items,
    evaluated?.sortOrder,
    evaluated?.rowBadges,
    search,
    filterMode,
    dateField,
    summaryFields,
    relationContext,
  ]);

  const filteredById = useMemo(() => {
    const map = new Map<number, CollectionItem>();
    for (const item of filteredItems) map.set(item.id, item);
    return map;
  }, [filteredItems]);

  const sectionsToRender = useMemo(() => {
    if (!evaluated?.sections || evaluated.sections.length === 0) return null;
    return evaluated.sections
      .map((sec) => ({
        title: sec.title,
        items: sec.itemIds
          .map((id) => filteredById.get(id))
          .filter((entry): entry is CollectionItem => Boolean(entry)),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [evaluated?.sections, filteredById]);

  const visibleCount = sectionsToRender
    ? sectionsToRender.reduce((acc, sec) => acc + sec.items.length, 0)
    : filteredItems.length;

  const handleToggleBool = async (item: CollectionItem, nextVal: boolean) => {
    if (!toggleBoolField) return;
    setActionError(null);
    try {
      await onUpdateItem(item, { [toggleBoolField.key]: nextVal });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Не удалось обновить запись.",
      );
    }
  };

  const handleAdjustStepper = async (item: CollectionItem, delta: number) => {
    if (!stepperField) return;
    setActionError(null);
    try {
      let nextFieldValue: unknown;
      if (hasUnitsField(stepperField)) {
        const current = readNumberUnitValue(
          item.values[stepperField.key],
          stepperField,
        );
        nextFieldValue = {
          value: roundNumber(current.value + delta),
          unit: current.unit,
        };
      } else {
        const rawVal = item.values[stepperField.key];
        const numeric =
          rawVal &&
          typeof rawVal === "object" &&
          !Array.isArray(rawVal) &&
          "value" in rawVal
            ? Number((rawVal as { value?: unknown }).value)
            : Number(rawVal);
        const base = Number.isFinite(numeric) ? numeric : 0;
        nextFieldValue = roundNumber(base + delta);
      }
      await onUpdateItem(item, { [stepperField.key]: nextFieldValue });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Не удалось изменить значение.",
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

    let stepperDisplay: { value: number; unit: string } | null = null;
    if (stepperField) {
      if (hasUnitsField(stepperField)) {
        stepperDisplay = readNumberUnitValue(
          item.values[stepperField.key],
          stepperField,
        );
      } else {
        const rawVal = item.values[stepperField.key];
        const numeric =
          rawVal &&
          typeof rawVal === "object" &&
          !Array.isArray(rawVal) &&
          "value" in rawVal
            ? Number((rawVal as { value?: unknown }).value)
            : Number(rawVal);
        stepperDisplay = {
          value: Number.isFinite(numeric) ? numeric : 0,
          unit: "",
        };
      }
    }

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
            onClick={() => void handleToggleBool(item, !isChecked)}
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
                    onChange={(delta) => void handleAdjustStepper(item, delta)}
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

  return (
    <div className="space-y-8">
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
        {items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Поиск"
                placeholder="Поиск по названию"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`${inputClass} pl-9 ${search ? "pr-9" : ""}`}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Очистить поиск"
                  className="absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {hasAttentionItems && (
              <div
                role="group"
                aria-label="Фильтр записей"
                className="inline-flex shrink-0 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={filterMode === "all"}
                  onClick={() => setFilterMode("all")}
                  className={`h-7 rounded-[4px] px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                    filterMode === "all"
                      ? "bg-[var(--bg)] text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  Все
                </button>
                <button
                  type="button"
                  aria-pressed={filterMode === "attention"}
                  onClick={() => setFilterMode("attention")}
                  className={`h-7 rounded-[4px] px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                    filterMode === "attention"
                      ? "bg-[var(--bg)] text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  Требуют внимания
                </button>
              </div>
            )}
          </div>
        )}

        {items.length === 0 ? (
          <EmptyState message="Записей пока нет. Нажмите «Добавить», чтобы создать первую." />
        ) : visibleCount === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] py-6">
            <p className="text-[13.5px] text-[var(--ink-muted)]">
              По фильтру ничего не найдено.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilterMode("all");
              }}
              className={btnGhostCompact}
            >
              Сбросить фильтр
            </button>
          </div>
        ) : sectionsToRender ? (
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
        ) : (
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {filteredItems.map((item) => renderItemRow(item))}
          </ul>
        )}
      </div>
    </div>
  );
}
