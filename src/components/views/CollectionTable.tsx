// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { Fragment, useMemo } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { formatShortRuDate } from "../../dateUtils";
import {
  formatFieldSummaryValue,
  getNumberStep,
  readBooleanValue,
  readImageAttachments,
  readStringValue,
} from "../../fieldUtils";
import type {
  CollectionItem,
  EvaluatedCollection,
  FieldDefinition,
  ScriptAction,
  ViewSortDir,
} from "../../types";
import type { RelationContext, ViewGroup } from "../../viewUtils";
import { btnSecondaryCompact, QuantityStepper } from "../ui";
import { getBadgeClasses, readStepperDisplay } from "./viewHelpers";

interface CollectionTableProps {
  items: CollectionItem[];
  groups: ViewGroup[] | null;
  visibleFields: FieldDefinition[];
  relationContext: RelationContext;
  evaluated?: EvaluatedCollection;
  sortBy: string | null;
  sortDir: ViewSortDir;
  busyId: string | null;
  collapsedGroups: ReadonlySet<string>;
  onToggleGroup: (groupKey: string) => void;
  onToggleSort: (fieldKey: string) => void;
  onOpenItem: (item: CollectionItem) => void;
  onToggleBool: (
    item: CollectionItem,
    field: FieldDefinition,
    nextVal: boolean,
  ) => Promise<void>;
  onAdjustStepper: (
    item: CollectionItem,
    field: FieldDefinition,
    delta: number,
  ) => Promise<void>;
  onRunAction: (key: string, action: ScriptAction) => Promise<void>;
}

const SORTABLE_FIELD_TYPES = new Set<FieldDefinition["type"]>([
  "text",
  "number",
  "date",
  "select",
  "boolean",
  "relation",
]);

function isRightAlignedField(field: FieldDefinition): boolean {
  return (field.type === "number" && !field.stepper) || field.type === "date";
}

export function CollectionTable({
  items,
  groups,
  visibleFields,
  relationContext,
  evaluated,
  sortBy,
  sortDir,
  busyId,
  collapsedGroups,
  onToggleGroup,
  onToggleSort,
  onOpenItem,
  onToggleBool,
  onAdjustStepper,
  onRunAction,
}: CollectionTableProps) {
  const toggleBoolField = useMemo(
    () => visibleFields.find((f) => f.type === "boolean"),
    [visibleFields],
  );

  const dataFields = useMemo(
    () => visibleFields.filter((f) => f.key !== toggleBoolField?.key),
    [visibleFields, toggleBoolField],
  );

  const hasStatusColumn = useMemo(() => {
    if (!evaluated) return false;
    return items.some(
      (item) =>
        Boolean(evaluated.rowBadges[item.id]) ||
        Boolean(evaluated.rowActions[item.id]),
    );
  }, [items, evaluated]);

  const totalColumns =
    (toggleBoolField ? 1 : 0) +
    1 +
    dataFields.length +
    (hasStatusColumn ? 1 : 0);

  const handleRowClick = (
    event: React.MouseEvent<HTMLTableRowElement>,
    item: CollectionItem,
  ) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea")) {
      return;
    }
    onOpenItem(item);
  };

  const renderSortIcon = (key: string) => {
    if (sortBy !== key) return null;
    return sortDir === "asc" ? (
      <ArrowUp
        className="h-3.5 w-3.5 shrink-0 text-[var(--ink)]"
        aria-hidden="true"
      />
    ) : (
      <ArrowDown
        className="h-3.5 w-3.5 shrink-0 text-[var(--ink)]"
        aria-hidden="true"
      />
    );
  };

  const renderCellValue = (item: CollectionItem, field: FieldDefinition) => {
    const raw = item.values[field.key];

    if (field.type === "image") {
      const photos = readImageAttachments(raw);
      const first = photos[0];
      if (!first) {
        return <span className="text-[var(--ink-muted)]">—</span>;
      }
      return (
        <div className="flex items-center gap-1.5">
          <img
            src={first.url}
            alt={first.filename}
            loading="lazy"
            className="h-8 w-8 shrink-0 rounded border border-[var(--border)] object-cover"
          />
          {photos.length > 1 && (
            <span className="text-xs tabular-nums text-[var(--ink-muted)]">
              +{photos.length - 1}
            </span>
          )}
        </div>
      );
    }

    if (field.type === "number" && field.stepper) {
      const display = readStepperDisplay(field, raw);
      return (
        <QuantityStepper
          itemName={item.name}
          quantity={display.value}
          unit={display.unit}
          step={getNumberStep(display.unit, field.step)}
          onChange={(delta) => void onAdjustStepper(item, field, delta)}
        />
      );
    }

    if (field.type === "boolean") {
      const checked = readBooleanValue(raw);
      return checked ? (
        <Check className="h-4 w-4 text-[var(--ink)]" aria-label={field.label} />
      ) : (
        <span className="text-[var(--ink-muted)]">—</span>
      );
    }

    if (field.type === "date") {
      const dateStr = readStringValue(raw).trim();
      if (!dateStr) {
        return <span className="text-[var(--ink-muted)]">—</span>;
      }
      return (
        <span className="tabular-nums whitespace-nowrap text-[var(--ink)]">
          {formatShortRuDate(dateStr)}
        </span>
      );
    }

    const formatted = formatFieldSummaryValue(field, raw, relationContext);
    if (!formatted) {
      return <span className="text-[var(--ink-muted)]">—</span>;
    }

    if (field.type === "number") {
      return (
        <span className="tabular-nums whitespace-nowrap text-[var(--ink)]">
          {formatted}
        </span>
      );
    }

    return (
      <span className="block max-w-[260px] truncate text-[var(--ink)]">
        {formatted}
      </span>
    );
  };

  const renderItemRow = (item: CollectionItem) => {
    const isChecked = toggleBoolField
      ? readBooleanValue(item.values[toggleBoolField.key])
      : false;
    const rowBadge = evaluated?.rowBadges[item.id];
    const rowAction = evaluated?.rowActions[item.id];

    return (
      <tr
        key={item.id}
        onClick={(e) => handleRowClick(e, item)}
        className="cursor-pointer transition-colors duration-150 hover:bg-[var(--bg-subtle)]"
      >
        {toggleBoolField && (
          <td className="w-10 py-2.5 pl-3 pr-1 align-middle">
            <button
              type="button"
              role="checkbox"
              aria-checked={isChecked}
              aria-label={`${toggleBoolField.label}: ${item.name}`}
              onClick={() =>
                void onToggleBool(item, toggleBoolField, !isChecked)
              }
              className={`inline-flex h-4 w-4 items-center justify-center rounded border align-middle transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                isChecked
                  ? "border-[var(--primary-bg)] bg-[var(--primary-bg)] text-[var(--primary-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--bg)] hover:border-[var(--ink-muted)]"
              }`}
            >
              {isChecked && <Check className="h-3 w-3" aria-hidden="true" />}
            </button>
          </td>
        )}

        <td className="min-w-[180px] py-2.5 px-3 align-middle">
          <button
            type="button"
            onClick={() => onOpenItem(item)}
            className={`block max-w-[320px] truncate text-left text-[13.5px] font-medium focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 ${
              isChecked
                ? "text-[var(--ink-muted)] line-through"
                : "text-[var(--ink)]"
            }`}
          >
            {item.name}
          </button>
        </td>

        {dataFields.map((field) => (
          <td
            key={field.key}
            className={`py-2.5 px-3 align-middle text-[13px] ${
              isRightAlignedField(field) ? "text-right" : "text-left"
            }`}
          >
            {renderCellValue(item, field)}
          </td>
        ))}

        {hasStatusColumn && (
          <td className="py-2.5 px-3 align-middle text-right">
            <div className="inline-flex items-center justify-end gap-2">
              {rowBadge && (
                <span
                  className={`inline-flex h-6 items-center rounded-md px-2 text-xs font-medium tabular-nums whitespace-nowrap ${getBadgeClasses(
                    rowBadge.tone,
                  )}`}
                >
                  {rowBadge.label}
                </span>
              )}
              {rowAction && (
                <button
                  type="button"
                  disabled={busyId === `row-${item.id}`}
                  onClick={() => void onRunAction(`row-${item.id}`, rowAction)}
                  className={btnSecondaryCompact}
                >
                  {busyId === `row-${item.id}`
                    ? "Выполнение…"
                    : rowAction.label}
                </button>
              )}
            </div>
          </td>
        )}
      </tr>
    );
  };

  return (
    <div className="overflow-x-auto border-y border-[var(--border)]">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--bg-subtle)]">
            {toggleBoolField && (
              <th scope="col" className="w-10 py-2.5 pl-3 pr-1">
                <span className="sr-only">{toggleBoolField.label}</span>
              </th>
            )}

            <th
              scope="col"
              aria-sort={
                sortBy === "__name__"
                  ? sortDir === "asc"
                    ? "ascending"
                    : "descending"
                  : "none"
              }
              className="py-2.5 px-3 text-xs font-medium text-[var(--ink-muted)] whitespace-nowrap"
            >
              <button
                type="button"
                onClick={() => onToggleSort("__name__")}
                className="inline-flex items-center gap-1 text-left transition-colors duration-150 hover:text-[var(--ink)] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <span>Название</span>
                {renderSortIcon("__name__")}
              </button>
            </th>

            {dataFields.map((field) => {
              const sortable = SORTABLE_FIELD_TYPES.has(field.type);
              const rightAlign = isRightAlignedField(field);
              return (
                <th
                  key={field.key}
                  scope="col"
                  aria-sort={
                    sortable
                      ? sortBy === field.key
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                      : undefined
                  }
                  className={`py-2.5 px-3 text-xs font-medium text-[var(--ink-muted)] whitespace-nowrap ${
                    rightAlign ? "text-right" : "text-left"
                  }`}
                >
                  {sortable ? (
                    <button
                      type="button"
                      onClick={() => onToggleSort(field.key)}
                      className={`inline-flex items-center gap-1 transition-colors duration-150 hover:text-[var(--ink)] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 ${
                        rightAlign ? "flex-row-reverse" : ""
                      }`}
                    >
                      <span>{field.label}</span>
                      {renderSortIcon(field.key)}
                    </button>
                  ) : (
                    <span>{field.label}</span>
                  )}
                </th>
              );
            })}

            {hasStatusColumn && (
              <th
                scope="col"
                className="py-2.5 px-3 text-right text-xs font-medium text-[var(--ink-muted)] whitespace-nowrap"
              >
                Статус
              </th>
            )}
          </tr>
        </thead>

        <tbody className="divide-y divide-[var(--border)]">
          {groups
            ? groups.map((group) => {
                const collapsed = collapsedGroups.has(group.key);
                return (
                  <Fragment key={group.key}>
                    <tr className="bg-[var(--bg-subtle)]">
                      <td colSpan={totalColumns} className="p-0">
                        <button
                          type="button"
                          aria-expanded={!collapsed}
                          onClick={() => onToggleGroup(group.key)}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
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
                      </td>
                    </tr>
                    {!collapsed &&
                      group.items.map((item) => renderItemRow(item))}
                  </Fragment>
                );
              })
            : items.map((item) => renderItemRow(item))}
        </tbody>
      </table>
    </div>
  );
}
