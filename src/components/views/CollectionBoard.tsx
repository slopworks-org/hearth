// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { formatShortRuDate } from "../../dateUtils";
import {
  formatFieldSummaryValue,
  getNumberStep,
  readBooleanValue,
  readImageAttachments,
  readStringValue,
} from "../../fieldUtils";
import type {
  Collection,
  CollectionItem,
  EvaluatedCollection,
  FieldDefinition,
  ScriptAction,
} from "../../types";
import {
  applyViewGrouping,
  type RelationContext,
  type ViewGroup,
} from "../../viewUtils";
import { btnSecondary, btnSecondaryCompact, QuantityStepper } from "../ui";
import { getBadgeClasses, readStepperDisplay } from "./viewHelpers";

interface CollectionBoardProps {
  collection: Collection;
  items: CollectionItem[];
  effectiveGroupField: FieldDefinition | null;
  visibleFields: FieldDefinition[];
  relationContext: RelationContext;
  evaluated?: EvaluatedCollection;
  isAdmin: boolean;
  busyId: string | null;
  onOpenSchema: () => void;
  onOpenItem: (item: CollectionItem) => void;
  onMoveItemToGroup: (
    item: CollectionItem,
    field: FieldDefinition,
    nextValue: unknown,
  ) => Promise<void>;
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

const HEARTH_ITEM_DRAG_MIME = "application/x-hearth-item-id";

function resolveGroupPatchValue(
  field: FieldDefinition,
  group: ViewGroup,
): unknown {
  if (field.type === "boolean") {
    return Boolean(group.rawValue);
  }
  if (field.type === "relation") {
    return group.rawValue === null ? null : Number(group.rawValue);
  }
  return group.rawValue === null ? null : String(group.rawValue);
}

function itemMatchesGroupValue(
  item: CollectionItem,
  field: FieldDefinition,
  group: ViewGroup,
): boolean {
  const raw = item.values[field.key];
  if (field.type === "boolean") {
    return readBooleanValue(raw) === Boolean(group.rawValue);
  }
  if (field.type === "relation") {
    const currentId =
      raw === null || raw === undefined || raw === "" ? null : Number(raw);
    const targetId = group.rawValue === null ? null : Number(group.rawValue);
    return currentId === targetId;
  }
  const currentStr = readStringValue(raw).trim();
  const targetStr = group.rawValue === null ? "" : String(group.rawValue);
  return currentStr === targetStr;
}

export function CollectionBoard({
  collection,
  items,
  effectiveGroupField,
  visibleFields,
  relationContext,
  evaluated,
  isAdmin,
  busyId,
  onOpenSchema,
  onOpenItem,
  onMoveItemToGroup,
  onToggleBool,
  onAdjustStepper,
  onRunAction,
}: CollectionBoardProps) {
  const [draggingItemId, setDraggingItemId] = useState<number | null>(null);
  const [dragOverGroupKey, setDragOverGroupKey] = useState<string | null>(null);

  useEffect(() => {
    setDraggingItemId(null);
    setDragOverGroupKey(null);
  }, [collection.id]);

  const cardFields = useMemo(() => {
    if (!effectiveGroupField) return visibleFields;
    return visibleFields.filter((f) => f.key !== effectiveGroupField.key);
  }, [visibleFields, effectiveGroupField]);

  const toggleBoolField = useMemo(
    () => cardFields.find((f) => f.type === "boolean"),
    [cardFields],
  );
  const stepperField = useMemo(
    () => cardFields.find((f) => f.type === "number" && f.stepper),
    [cardFields],
  );
  const dateField = useMemo(
    () => cardFields.find((f) => f.type === "date"),
    [cardFields],
  );
  const imageField = useMemo(
    () => cardFields.find((f) => f.type === "image"),
    [cardFields],
  );

  const summaryFields = useMemo(
    () =>
      cardFields.filter(
        (f) =>
          f.key !== toggleBoolField?.key &&
          f.key !== stepperField?.key &&
          f.key !== dateField?.key &&
          f.key !== imageField?.key,
      ),
    [cardFields, toggleBoolField, stepperField, dateField, imageField],
  );

  const groups = useMemo(() => {
    if (!effectiveGroupField) return null;
    return applyViewGrouping(
      items,
      collection,
      effectiveGroupField.key,
      relationContext,
      { includeEmptySchemaGroups: true },
    );
  }, [items, collection, effectiveGroupField, relationContext]);

  const itemById = useMemo(() => {
    const map = new Map<number, CollectionItem>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  if (!effectiveGroupField || !groups) {
    return (
      <div className="space-y-4 border-t border-[var(--border)] py-8">
        <p className="text-[13.5px] text-[var(--ink-muted)]">
          Для доски нужно поле типа «Выбор», «Флажок» или «Связь».
        </p>
        {isAdmin && (
          <button type="button" onClick={onOpenSchema} className={btnSecondary}>
            Настроить поля
          </button>
        )}
      </div>
    );
  }

  const getValidDraggedItem = (
    dataTransfer: DataTransfer,
  ): CollectionItem | null => {
    if (draggingItemId === null) return null;
    const item = itemById.get(draggingItemId);
    if (!item || item.collection_id !== collection.id) return null;
    const types = Array.from(dataTransfer.types);
    if (types.length > 0 && !types.includes(HEARTH_ITEM_DRAG_MIME)) {
      return null;
    }
    const transferredId = dataTransfer.getData(HEARTH_ITEM_DRAG_MIME);
    if (transferredId && transferredId !== String(draggingItemId)) {
      return null;
    }
    return item;
  };

  const handleDropOnGroup = (
    event: React.DragEvent<HTMLElement>,
    group: ViewGroup,
  ) => {
    const item = getValidDraggedItem(event.dataTransfer);
    if (!item) return;

    event.preventDefault();
    setDragOverGroupKey(null);
    setDraggingItemId(null);

    if (itemMatchesGroupValue(item, effectiveGroupField, group)) return;
    const nextValue = resolveGroupPatchValue(effectiveGroupField, group);
    void onMoveItemToGroup(item, effectiveGroupField, nextValue);
  };

  return (
    <div className="flex items-start gap-4 overflow-x-auto pb-2">
      {groups.map((group) => {
        const isDragOver = dragOverGroupKey === group.key;

        return (
          <section
            key={group.key}
            aria-label={group.title}
            onDragOver={(e) => {
              if (!getValidDraggedItem(e.dataTransfer)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragOverGroupKey !== group.key) {
                setDragOverGroupKey(group.key);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOverGroupKey((prev) =>
                  prev === group.key ? null : prev,
                );
              }
            }}
            onDrop={(e) => handleDropOnGroup(e, group)}
            className={`w-[272px] shrink-0 rounded-lg border p-2.5 transition-colors duration-150 ${
              isDragOver
                ? "border-[var(--ink)] bg-[var(--bg-hover)]"
                : "border-[var(--border)] bg-[var(--bg-subtle)]"
            }`}
          >
            <header className="flex items-center justify-between gap-2 px-1 pb-2.5">
              <h2 className="truncate text-[13px] font-medium text-[var(--ink)]">
                {group.title}
              </h2>
              <span className="shrink-0 text-xs tabular-nums text-[var(--ink-muted)]">
                {group.items.length}
              </span>
            </header>

            {group.items.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--ink-muted)]">
                Нет записей
              </p>
            ) : (
              <div className="space-y-2">
                {group.items.map((item) => {
                  const isChecked = toggleBoolField
                    ? readBooleanValue(item.values[toggleBoolField.key])
                    : false;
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
                    ? readStepperDisplay(
                        stepperField,
                        item.values[stepperField.key],
                      )
                    : null;

                  const summaryParts = summaryFields
                    .map((field) => {
                      const val = formatFieldSummaryValue(
                        field,
                        item.values[field.key],
                        relationContext,
                      );
                      return val ? { key: field.key, value: val } : null;
                    })
                    .filter(
                      (entry): entry is { key: string; value: string } =>
                        entry !== null,
                    );

                  const isDragging = draggingItemId === item.id;

                  return (
                    <article
                      key={item.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData(
                          HEARTH_ITEM_DRAG_MIME,
                          String(item.id),
                        );
                        setDraggingItemId(item.id);
                      }}
                      onDragEnd={() => {
                        setDraggingItemId(null);
                        setDragOverGroupKey(null);
                      }}
                      className={`relative space-y-2 rounded-md border border-[var(--border)] bg-[var(--active-card-bg)] p-3 shadow-[var(--active-card-shadow)] transition-colors duration-150 hover:border-[var(--border-strong)] ${
                        isDragging ? "opacity-50" : ""
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {toggleBoolField && (
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={isChecked}
                            aria-label={`${toggleBoolField.label}: ${item.name}`}
                            onClick={() =>
                              void onToggleBool(
                                item,
                                toggleBoolField,
                                !isChecked,
                              )
                            }
                            className={`relative z-10 mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                              isChecked
                                ? "border-[var(--primary-bg)] bg-[var(--primary-bg)] text-[var(--primary-ink)]"
                                : "border-[var(--border-strong)] bg-[var(--bg)] hover:border-[var(--ink-muted)]"
                            }`}
                          >
                            {isChecked && (
                              <Check className="h-3 w-3" aria-hidden="true" />
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onOpenItem(item)}
                          className={`min-w-0 flex-1 break-words text-left text-[13.5px] font-medium leading-snug after:absolute after:inset-0 after:content-[''] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 ${
                            isChecked
                              ? "text-[var(--ink-muted)] line-through"
                              : "text-[var(--ink)]"
                          }`}
                        >
                          {item.name}
                        </button>

                        {firstPhoto && (
                          <img
                            src={firstPhoto.url}
                            alt={firstPhoto.filename}
                            loading="lazy"
                            className="h-9 w-9 shrink-0 rounded border border-[var(--border)] object-cover"
                          />
                        )}
                      </div>

                      {summaryParts.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ink-muted)]">
                          {summaryParts.map((part) => (
                            <span
                              key={part.key}
                              className="max-w-full truncate"
                            >
                              {part.value}
                            </span>
                          ))}
                        </div>
                      )}

                      {(rowBadge || formattedDate) && (
                        <div className="flex items-center gap-2">
                          {rowBadge ? (
                            <span
                              className={`inline-flex h-6 items-center rounded-md px-2 text-xs font-medium tabular-nums whitespace-nowrap ${getBadgeClasses(
                                rowBadge.tone,
                              )}`}
                            >
                              {rowBadge.label}
                            </span>
                          ) : formattedDate ? (
                            <span className="text-[12px] tabular-nums text-[var(--ink-muted)]">
                              {formattedDate}
                            </span>
                          ) : null}
                        </div>
                      )}

                      {(stepperDisplay || rowAction) && (
                        <div className="relative z-10 flex flex-wrap items-center gap-2 pt-0.5">
                          {stepperDisplay && stepperField && (
                            <QuantityStepper
                              itemName={item.name}
                              quantity={stepperDisplay.value}
                              unit={stepperDisplay.unit}
                              step={getNumberStep(
                                stepperDisplay.unit,
                                stepperField.step,
                              )}
                              onChange={(delta) =>
                                void onAdjustStepper(item, stepperField, delta)
                              }
                            />
                          )}

                          {rowAction && (
                            <button
                              type="button"
                              disabled={busyId === `row-${item.id}`}
                              onClick={() =>
                                void onRunAction(`row-${item.id}`, rowAction)
                              }
                              className={btnSecondaryCompact}
                            >
                              {busyId === `row-${item.id}`
                                ? "Выполнение…"
                                : rowAction.label}
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
