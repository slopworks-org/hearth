// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Columns3,
  Eye,
  Layers,
  List,
  ListFilter,
  Plus,
  Search,
  Table2,
  X,
} from "lucide-react";
import type {
  Collection,
  CollectionItem,
  FieldDefinition,
  ViewConfig,
  ViewFilter,
  ViewFilterOp,
  ViewLayout,
} from "../../types";
import {
  getBoardGroupableFields,
  getFilterOperatorsForField,
  getGroupableFields,
  getSortableFields,
  VIEW_LAYOUT_LABELS,
} from "../../viewUtils";
import {
  btnGhostCompact,
  btnSecondaryCompact,
  inputCompactClass,
  selectCompactClass,
} from "../ui";
import { useDismissPopover } from "./viewHelpers";

interface ViewToolbarProps {
  collection: Collection;
  allCollections: Collection[];
  itemsByCollection: Record<number, CollectionItem[]>;
  search: string;
  onSearchChange: (value: string) => void;
  layout: ViewLayout;
  onLayoutChange: (layout: ViewLayout) => void;
  config: ViewConfig;
  onConfigChange: (next: ViewConfig) => void;
  hasAttentionItems: boolean;
  effectiveBoardGroupField: FieldDefinition | null;
}

type PopoverKind = "filter" | "group" | "sort" | "fields" | null;
type PopoverKey = Exclude<PopoverKind, null>;

const POPOVER_WIDTH_PX: Record<PopoverKey, number> = {
  filter: 460,
  group: 224,
  sort: 256,
  fields: 240,
};

const SM_BREAKPOINT_PX = 640;
const VIEWPORT_EDGE_PADDING_PX = 8;

const LAYOUT_ITEMS: Array<{
  value: ViewLayout;
  label: string;
  icon: typeof List;
}> = [
  { value: "list", label: VIEW_LAYOUT_LABELS.list, icon: List },
  { value: "table", label: VIEW_LAYOUT_LABELS.table, icon: Table2 },
  { value: "board", label: VIEW_LAYOUT_LABELS.board, icon: Columns3 },
];

function createFilterId(): string {
  return `flt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function controlButtonClass(active: boolean): string {
  return `inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 ${
    active
      ? "border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--ink)] hover:bg-[var(--bg-hover)]"
      : "border-[var(--border)] bg-[var(--bg)] text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
  }`;
}

export function ViewToolbar({
  collection,
  allCollections,
  itemsByCollection,
  search,
  onSearchChange,
  layout,
  onLayoutChange,
  config,
  onConfigChange,
  hasAttentionItems,
  effectiveBoardGroupField,
}: ViewToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Record<PopoverKey, HTMLButtonElement | null>>({
    filter: null,
    group: null,
    sort: null,
    fields: null,
  });
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const attentionCheckboxId = useId();
  const [openPopover, setOpenPopover] = useState<PopoverKind>(null);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties | undefined>(
    undefined,
  );

  const closePopover = useCallback(() => {
    setOpenPopover(null);
  }, []);

  useLayoutEffect(() => {
    activeTriggerRef.current = openPopover
      ? triggerRefs.current[openPopover]
      : null;
  }, [openPopover]);

  useDismissPopover(
    popoverRef,
    activeTriggerRef,
    openPopover !== null,
    closePopover,
  );

  useLayoutEffect(() => {
    if (!openPopover) {
      setPopoverStyle(undefined);
      return;
    }

    const updatePosition = () => {
      if (window.innerWidth < SM_BREAKPOINT_PX) {
        setPopoverStyle(undefined);
        return;
      }

      const toolbarEl = toolbarRef.current;
      const triggerEl = triggerRefs.current[openPopover];
      const popoverEl = popoverRef.current;
      if (!toolbarEl || !triggerEl) return;

      const toolbarRect = toolbarEl.getBoundingClientRect();
      const triggerRect = triggerEl.getBoundingClientRect();

      const minLeft = Math.max(toolbarRect.left, VIEWPORT_EDGE_PADDING_PX);
      const maxRight = Math.min(
        toolbarRect.right,
        window.innerWidth - VIEWPORT_EDGE_PADDING_PX,
      );
      const availableWidth = Math.max(0, Math.floor(maxRight - minLeft));
      const desiredWidth = POPOVER_WIDTH_PX[openPopover];
      const measuredWidth = popoverEl?.offsetWidth || desiredWidth;
      const clampedMeasured =
        availableWidth > 0
          ? Math.min(measuredWidth, availableWidth)
          : measuredWidth;
      const popoverWidth =
        availableWidth > 0
          ? Math.min(Math.max(clampedMeasured, desiredWidth), availableWidth)
          : measuredWidth;

      let desiredLeft: number;
      const rightAlignedLeft = triggerRect.right - popoverWidth;
      const leftAlignedLeft = triggerRect.left;

      if (rightAlignedLeft >= minLeft && triggerRect.right <= maxRight) {
        desiredLeft = rightAlignedLeft;
      } else if (
        leftAlignedLeft >= minLeft &&
        leftAlignedLeft + popoverWidth <= maxRight
      ) {
        desiredLeft = leftAlignedLeft;
      } else {
        const clampedMaxLeft = Math.max(minLeft, maxRight - popoverWidth);
        desiredLeft = Math.min(
          Math.max(leftAlignedLeft, minLeft),
          clampedMaxLeft,
        );
      }

      const offsetParent =
        popoverEl?.offsetParent instanceof HTMLElement
          ? popoverEl.offsetParent
          : triggerEl.parentElement;
      const parentLeft = offsetParent
        ? offsetParent.getBoundingClientRect().left
        : triggerRect.left;
      const nextLeft = Math.round(desiredLeft - parentLeft);
      const nextMaxWidth = availableWidth > 0 ? availableWidth : undefined;

      setPopoverStyle((prev) =>
        prev?.left === nextLeft &&
        prev?.right === "auto" &&
        prev?.maxWidth === nextMaxWidth
          ? prev
          : {
              left: nextLeft,
              right: "auto",
              ...(nextMaxWidth !== undefined ? { maxWidth: nextMaxWidth } : {}),
            },
      );
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    const resizeObserver =
      typeof ResizeObserver !== "undefined" && toolbarRef.current
        ? new ResizeObserver(updatePosition)
        : null;
    if (resizeObserver && toolbarRef.current) {
      resizeObserver.observe(toolbarRef.current);
    }
    return () => {
      window.removeEventListener("resize", updatePosition);
      resizeObserver?.disconnect();
    };
  }, [
    openPopover,
    config,
    layout,
    hasAttentionItems,
    effectiveBoardGroupField,
    search,
  ]);

  const togglePopover = (kind: PopoverKey) => {
    if (openPopover === kind) {
      setOpenPopover(null);
      return;
    }
    activeTriggerRef.current = triggerRefs.current[kind];
    setOpenPopover(kind);
  };

  const fieldByKey = useMemo(() => {
    const map = new Map<string, FieldDefinition>();
    for (const f of collection.fields) {
      map.set(f.key, f);
    }
    return map;
  }, [collection.fields]);

  const groupableFields = useMemo(
    () =>
      layout === "board"
        ? getBoardGroupableFields(collection)
        : getGroupableFields(collection),
    [collection, layout],
  );

  const sortableFields = useMemo(
    () => getSortableFields(collection),
    [collection],
  );

  const activeGroupField = useMemo(() => {
    if (layout === "board") return effectiveBoardGroupField;
    if (!config.groupBy) return null;
    return groupableFields.find((f) => f.key === config.groupBy) ?? null;
  }, [layout, effectiveBoardGroupField, config.groupBy, groupableFields]);

  const activeSortDescriptor = useMemo(() => {
    if (!config.sortBy) return null;
    return sortableFields.find((s) => s.key === config.sortBy) ?? null;
  }, [config.sortBy, sortableFields]);

  const activeFilterCount =
    config.filters.length + (hasAttentionItems && config.attentionOnly ? 1 : 0);

  const handleAddFilter = () => {
    const nextFilter: ViewFilter = {
      id: createFilterId(),
      field: "__name__",
      op: "contains",
      value: "",
    };
    onConfigChange({
      ...config,
      filters: [...config.filters, nextFilter],
    });
  };

  const handleUpdateFilter = (
    id: string,
    updater: (current: ViewFilter) => ViewFilter,
  ) => {
    onConfigChange({
      ...config,
      filters: config.filters.map((f) => (f.id === id ? updater(f) : f)),
    });
  };

  const handleRemoveFilter = (id: string) => {
    onConfigChange({
      ...config,
      filters: config.filters.filter((f) => f.id !== id),
    });
  };

  const handleChangeFilterField = (
    filter: ViewFilter,
    nextFieldKey: string,
  ) => {
    const targetField: FieldDefinition | "__name__" =
      nextFieldKey === "__name__"
        ? "__name__"
        : (fieldByKey.get(nextFieldKey) ?? "__name__");
    const ops = getFilterOperatorsForField(targetField);
    const firstOp = ops[0];
    const nextOp: ViewFilterOp = firstOp ? firstOp.op : "contains";
    handleUpdateFilter(filter.id, () =>
      firstOp && !firstOp.needsValue
        ? { id: filter.id, field: nextFieldKey, op: nextOp }
        : { id: filter.id, field: nextFieldKey, op: nextOp, value: "" },
    );
  };

  const handleChangeFilterOp = (
    filter: ViewFilter,
    nextOp: ViewFilterOp,
    needsValue: boolean,
  ) => {
    handleUpdateFilter(filter.id, (current) => {
      if (!needsValue) {
        return { id: current.id, field: current.field, op: nextOp };
      }
      return {
        id: current.id,
        field: current.field,
        op: nextOp,
        value: current.value ?? "",
      };
    });
  };

  const handleToggleVisibleField = (fieldKey: string) => {
    const currentVisible =
      config.visibleFields === null
        ? collection.fields.filter((f) => f.showInList).map((f) => f.key)
        : config.visibleFields;
    const set = new Set(currentVisible);
    if (set.has(fieldKey)) {
      set.delete(fieldKey);
    } else {
      set.add(fieldKey);
    }
    const ordered = collection.fields
      .filter((f) => set.has(f.key))
      .map((f) => f.key);
    onConfigChange({
      ...config,
      visibleFields: ordered,
    });
  };

  const isFieldVisible = (field: FieldDefinition): boolean => {
    if (config.visibleFields === null) return field.showInList;
    return config.visibleFields.includes(field.key);
  };

  const renderFilterValueControl = (
    filter: ViewFilter,
    fieldDef: FieldDefinition | "__name__",
  ) => {
    const strVal =
      filter.value === null || filter.value === undefined
        ? ""
        : String(filter.value);

    if (
      fieldDef !== "__name__" &&
      fieldDef.type === "select" &&
      filter.op !== "contains" &&
      fieldDef.options &&
      fieldDef.options.length > 0
    ) {
      return (
        <select
          aria-label="Значение фильтра"
          value={strVal}
          onChange={(e) =>
            handleUpdateFilter(filter.id, (cur) => ({
              ...cur,
              value: e.target.value,
            }))
          }
          className={`${selectCompactClass} min-w-0 flex-1`}
        >
          <option value="">Любое</option>
          {fieldDef.options.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }

    if (fieldDef !== "__name__" && fieldDef.type === "relation") {
      const targetCol = fieldDef.targetCollectionSlug
        ? allCollections.find((c) => c.slug === fieldDef.targetCollectionSlug)
        : undefined;
      const targetItems = targetCol
        ? (itemsByCollection[targetCol.id] ?? [])
        : [];
      if (targetItems.length > 0) {
        return (
          <select
            aria-label="Значение фильтра"
            value={strVal}
            onChange={(e) =>
              handleUpdateFilter(filter.id, (cur) => ({
                ...cur,
                value: e.target.value ? Number(e.target.value) : "",
              }))
            }
            className={`${selectCompactClass} min-w-0 flex-1`}
          >
            <option value="">Любое</option>
            {targetItems.map((entry) => (
              <option key={entry.id} value={String(entry.id)}>
                {entry.name}
              </option>
            ))}
          </select>
        );
      }
    }

    if (fieldDef !== "__name__" && fieldDef.type === "date") {
      return (
        <input
          type="date"
          aria-label="Значение фильтра"
          value={strVal}
          onChange={(e) =>
            handleUpdateFilter(filter.id, (cur) => ({
              ...cur,
              value: e.target.value,
            }))
          }
          className={`${inputCompactClass} min-w-0 flex-1`}
        />
      );
    }

    if (fieldDef !== "__name__" && fieldDef.type === "number") {
      return (
        <input
          type="number"
          step="any"
          aria-label="Значение фильтра"
          placeholder="Число"
          value={strVal}
          onChange={(e) =>
            handleUpdateFilter(filter.id, (cur) => ({
              ...cur,
              value: e.target.value,
            }))
          }
          className={`${inputCompactClass} min-w-0 flex-1 tabular-nums`}
        />
      );
    }

    return (
      <input
        type="text"
        aria-label="Значение фильтра"
        placeholder="Значение"
        value={strVal}
        onChange={(e) =>
          handleUpdateFilter(filter.id, (cur) => ({
            ...cur,
            value: e.target.value,
          }))
        }
        className={`${inputCompactClass} min-w-0 flex-1`}
      />
    );
  };

  return (
    <div
      ref={toolbarRef}
      className="relative flex flex-wrap items-center justify-between gap-2"
    >
      <div className="relative min-w-[200px] flex-1 basis-[200px] sm:max-w-xs">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
          aria-hidden="true"
        />
        <input
          type="search"
          aria-label="Поиск"
          placeholder="Поиск по названию"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          className={`${inputCompactClass} w-full pl-9 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none ${search ? "pr-8" : ""}`}
        />
        {search && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Очистить поиск"
            className="absolute right-1 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Режим отображения"
          className="inline-flex h-8 shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5"
        >
          {LAYOUT_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = layout === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => onLayoutChange(item.value)}
                className={`inline-flex h-full items-center gap-1.5 rounded-[4px] px-2 text-xs font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                  active
                    ? "bg-[var(--active-card-bg)] text-[var(--ink)] shadow-[var(--active-card-shadow)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Filter popover */}
        <div className="sm:relative">
          <button
            ref={(el) => {
              triggerRefs.current.filter = el;
            }}
            type="button"
            aria-expanded={openPopover === "filter"}
            onClick={() => togglePopover("filter")}
            className={controlButtonClass(activeFilterCount > 0)}
          >
            <ListFilter className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Фильтр</span>
            {activeFilterCount > 0 && (
              <span className="tabular-nums text-[var(--ink)]">
                {activeFilterCount}
              </span>
            )}
          </button>

          {openPopover === "filter" && (
            <div
              ref={popoverRef}
              style={popoverStyle}
              className="absolute left-0 right-0 top-full z-30 mt-2 max-w-[calc(100vw-1rem)] rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 shadow-[var(--dialog-shadow)] sm:mt-1.5 sm:w-[460px]"
            >
              <div className="space-y-3">
                {config.filters.length > 0 && (
                  <div className="space-y-2">
                    {config.filters.map((filter) => {
                      const fieldDef: FieldDefinition | "__name__" =
                        filter.field === "__name__"
                          ? "__name__"
                          : (fieldByKey.get(filter.field) ?? "__name__");
                      const ops = getFilterOperatorsForField(fieldDef);
                      const currentOpMeta =
                        ops.find((o) => o.op === filter.op) ?? ops[0];

                      return (
                        <div
                          key={filter.id}
                          className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap"
                        >
                          <select
                            aria-label="Поле фильтра"
                            value={
                              filter.field === "__name__" ||
                              fieldByKey.has(filter.field)
                                ? filter.field
                                : "__name__"
                            }
                            onChange={(e) =>
                              handleChangeFilterField(filter, e.target.value)
                            }
                            className={`${selectCompactClass} w-full sm:w-32 sm:shrink-0`}
                          >
                            <option value="__name__">Название</option>
                            {collection.fields.map((field) => (
                              <option key={field.key} value={field.key}>
                                {field.label}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label="Условие фильтра"
                            value={currentOpMeta?.op ?? filter.op}
                            onChange={(e) => {
                              const nextOp = e.target.value as ViewFilterOp;
                              const nextMeta = ops.find((o) => o.op === nextOp);
                              handleChangeFilterOp(
                                filter,
                                nextOp,
                                Boolean(nextMeta?.needsValue),
                              );
                            }}
                            className={`${selectCompactClass} min-w-0 flex-1 sm:w-32 sm:flex-none sm:shrink-0`}
                          >
                            {ops.map((opItem) => (
                              <option key={opItem.op} value={opItem.op}>
                                {opItem.label}
                              </option>
                            ))}
                          </select>

                          {currentOpMeta?.needsValue &&
                            renderFilterValueControl(filter, fieldDef)}

                          <button
                            type="button"
                            aria-label="Удалить условие"
                            onClick={() => handleRemoveFilter(filter.id)}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {hasAttentionItems && (
                  <label
                    htmlFor={attentionCheckboxId}
                    className="flex cursor-pointer items-center gap-2 py-1 text-[13px] text-[var(--ink)]"
                  >
                    <input
                      id={attentionCheckboxId}
                      type="checkbox"
                      checked={Boolean(config.attentionOnly)}
                      onChange={(e) =>
                        onConfigChange({
                          ...config,
                          attentionOnly: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--primary-bg)]"
                    />
                    <span>Только требующие внимания</span>
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleAddFilter}
                    className={btnSecondaryCompact}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Добавить условие</span>
                  </button>

                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onConfigChange({
                          ...config,
                          filters: [],
                          attentionOnly: false,
                        })
                      }
                      className={btnGhostCompact}
                    >
                      Сбросить фильтры
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Group popover */}
        {groupableFields.length > 0 && (
          <div className="sm:relative">
            <button
              ref={(el) => {
                triggerRefs.current.group = el;
              }}
              type="button"
              aria-expanded={openPopover === "group"}
              onClick={() => togglePopover("group")}
              className={controlButtonClass(
                layout === "board"
                  ? activeGroupField !== null
                  : config.groupBy !== null,
              )}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="max-w-[140px] truncate">
                {activeGroupField
                  ? `Группа: ${activeGroupField.label}`
                  : "Группировка"}
              </span>
            </button>

            {openPopover === "group" && (
              <div
                ref={popoverRef}
                style={popoverStyle}
                className="absolute left-0 right-0 top-full z-30 mt-2 max-w-[calc(100vw-1rem)] rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--dialog-shadow)] sm:mt-1.5 sm:w-56"
              >
                <div className="max-h-64 space-y-0.5 overflow-y-auto">
                  {layout !== "board" && (
                    <button
                      type="button"
                      onClick={() => {
                        onConfigChange({ ...config, groupBy: null });
                        closePopover();
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                    >
                      <span className="truncate">Без группировки</span>
                      {config.groupBy === null && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0 text-[var(--ink)]"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )}

                  {groupableFields.map((field) => {
                    const isSelected = activeGroupField?.key === field.key;
                    return (
                      <button
                        key={field.key}
                        type="button"
                        onClick={() => {
                          onConfigChange({ ...config, groupBy: field.key });
                          closePopover();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                      >
                        <span className="truncate">{field.label}</span>
                        {isSelected && (
                          <Check
                            className="h-3.5 w-3.5 shrink-0 text-[var(--ink)]"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Sort popover */}
        <div className="sm:relative">
          <button
            ref={(el) => {
              triggerRefs.current.sort = el;
            }}
            type="button"
            aria-expanded={openPopover === "sort"}
            onClick={() => togglePopover("sort")}
            className={controlButtonClass(activeSortDescriptor !== null)}
          >
            <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="max-w-[150px] truncate">
              {activeSortDescriptor
                ? `Сортировка: ${activeSortDescriptor.label}`
                : "Сортировка"}
            </span>
            {activeSortDescriptor &&
              (config.sortDir === "asc" ? (
                <ArrowUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ArrowDown
                  className="h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
              ))}
          </button>

          {openPopover === "sort" && (
            <div
              ref={popoverRef}
              style={popoverStyle}
              className="absolute left-0 right-0 top-full z-30 mt-2 max-w-[calc(100vw-1rem)] rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--dialog-shadow)] sm:mt-1.5 sm:w-64"
            >
              <div className="max-h-64 space-y-0.5 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => {
                    onConfigChange({
                      ...config,
                      sortBy: null,
                      sortDir: "asc",
                    });
                    closePopover();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                >
                  <span className="truncate">По умолчанию</span>
                  {config.sortBy === null && (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--ink)]"
                      aria-hidden="true"
                    />
                  )}
                </button>

                {sortableFields.map((entry) => {
                  const isSelected = config.sortBy === entry.key;
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() =>
                        onConfigChange({
                          ...config,
                          sortBy: entry.key,
                        })
                      }
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                    >
                      <span className="truncate">{entry.label}</span>
                      {isSelected && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0 text-[var(--ink)]"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {config.sortBy !== null && (
                <div className="mt-1.5 border-t border-[var(--border)] pt-2 px-1 pb-1">
                  <div
                    role="group"
                    aria-label="Направление сортировки"
                    className="grid grid-cols-2 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5"
                  >
                    <button
                      type="button"
                      aria-pressed={config.sortDir === "asc"}
                      onClick={() =>
                        onConfigChange({ ...config, sortDir: "asc" })
                      }
                      className={`h-7 rounded-[4px] px-2 text-xs font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                        config.sortDir === "asc"
                          ? "bg-[var(--active-card-bg)] text-[var(--ink)] shadow-[var(--active-card-shadow)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      По возрастанию
                    </button>
                    <button
                      type="button"
                      aria-pressed={config.sortDir === "desc"}
                      onClick={() =>
                        onConfigChange({ ...config, sortDir: "desc" })
                      }
                      className={`h-7 rounded-[4px] px-2 text-xs font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                        config.sortDir === "desc"
                          ? "bg-[var(--active-card-bg)] text-[var(--ink)] shadow-[var(--active-card-shadow)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      По убыванию
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Visible fields popover */}
        {collection.fields.length > 0 && (
          <div className="sm:relative">
            <button
              ref={(el) => {
                triggerRefs.current.fields = el;
              }}
              type="button"
              aria-expanded={openPopover === "fields"}
              onClick={() => togglePopover("fields")}
              className={controlButtonClass(config.visibleFields !== null)}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Поля</span>
            </button>

            {openPopover === "fields" && (
              <div
                ref={popoverRef}
                style={popoverStyle}
                className="absolute left-0 right-0 top-full z-30 mt-2 max-w-[calc(100vw-1rem)] rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2 shadow-[var(--dialog-shadow)] sm:mt-1.5 sm:w-60"
              >
                <div className="max-h-64 space-y-0.5 overflow-y-auto">
                  {collection.fields.map((field) => {
                    const checked = isFieldVisible(field);
                    return (
                      <label
                        key={field.key}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleVisibleField(field.key)}
                          className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--primary-bg)]"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {field.label}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {config.visibleFields !== null && (
                  <div className="mt-1.5 border-t border-[var(--border)] pt-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onConfigChange({ ...config, visibleFields: null })
                      }
                      className={`${btnGhostCompact} w-full justify-center`}
                    >
                      По умолчанию
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
