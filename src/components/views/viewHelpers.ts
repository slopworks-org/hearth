// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { useEffect, type RefObject } from "react";
import {
  hasUnitsField,
  readNumberUnitValue,
  roundNumber,
} from "../../fieldUtils";
import type { Collection, FieldDefinition, ScriptBadge } from "../../types";

export function getBadgeClasses(tone: ScriptBadge["tone"]): string {
  if (tone === "danger") {
    return "border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]";
  }
  if (tone === "warn") {
    return "border border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-ink)]";
  }
  return "border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-muted)]";
}

export function resolveVisibleFields(
  collection: Collection,
  visibleFields: string[] | null,
): FieldDefinition[] {
  if (visibleFields === null) {
    return collection.fields.filter((f) => f.showInList);
  }
  const visibleSet = new Set(visibleFields);
  return collection.fields.filter((f) => visibleSet.has(f.key));
}

export function readStepperDisplay(
  field: FieldDefinition,
  raw: unknown,
): { value: number; unit: string } {
  if (hasUnitsField(field)) {
    return readNumberUnitValue(raw, field);
  }
  const numeric =
    raw && typeof raw === "object" && !Array.isArray(raw) && "value" in raw
      ? Number((raw as { value?: unknown }).value)
      : Number(raw);
  return {
    value: Number.isFinite(numeric) ? numeric : 0,
    unit: "",
  };
}

export function computeStepperNextValue(
  field: FieldDefinition,
  raw: unknown,
  delta: number,
): unknown {
  if (hasUnitsField(field)) {
    const current = readNumberUnitValue(raw, field);
    return {
      value: roundNumber(current.value + delta),
      unit: current.unit,
    };
  }
  const current = readStepperDisplay(field, raw);
  return roundNumber(current.value + delta);
}

export function useDismissPopover(
  popoverRef: RefObject<HTMLElement | null>,
  triggerRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
): void {
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      const insidePopover = Boolean(popoverRef.current?.contains(target));
      const insideTrigger = Boolean(triggerRef.current?.contains(target));
      if (!insidePopover && !insideTrigger) {
        onClose();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        const trigger = triggerRef.current;
        onClose();
        if (trigger && trigger.isConnected) {
          trigger.focus();
        }
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [popoverRef, triggerRef, open, onClose]);
}
