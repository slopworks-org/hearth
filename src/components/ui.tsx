import { useState, type ReactNode } from "react";
import { Check, Copy, Minus, Plus, Trash2 } from "lucide-react";

export const btnPrimary =
  "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--primary-bg)] px-3.5 text-[13px] font-medium text-[var(--primary-ink)] transition-colors duration-150 hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export const btnSecondary =
  "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3.5 text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export const btnSecondaryCompact =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 text-[13px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export const btnGhostCompact =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

const btnDangerCompact =
  "inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 text-[12px] font-medium text-[var(--danger-ink)] transition-colors duration-150 hover:border-[var(--danger-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export const inputClass =
  "h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] transition-colors duration-150 focus:border-[var(--ink-muted)] focus:outline-none";

export const inputCompactClass =
  "h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] transition-colors duration-150 focus:border-[var(--ink-muted)] focus:outline-none";

export const textareaClass =
  "w-full resize-y rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[13px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-muted)] transition-colors duration-150 focus:border-[var(--ink-muted)] focus:outline-none";

export const selectClass =
  "h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--ink)] transition-colors duration-150 focus:border-[var(--ink-muted)] focus:outline-none";

export const selectCompactClass =
  "h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--ink)] transition-colors duration-150 focus:border-[var(--ink-muted)] focus:outline-none";

export const labelClass = "text-[12px] font-medium text-[var(--ink-muted)]";

interface SectionHeaderProps {
  title: string;
  action?: ReactNode;
}

export function SectionHeader({ title, action }: SectionHeaderProps) {
  return (
    <header className="flex min-h-9 flex-wrap items-center justify-between gap-3">
      <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]">
        {title}
      </h1>
      {action}
    </header>
  );
}

interface QuantityStepperProps {
  itemName: string;
  quantity: number;
  unit: string;
  step: number;
  onChange: (delta: number) => void;
}

export function QuantityStepper({
  itemName,
  quantity,
  unit,
  step,
  onChange,
}: QuantityStepperProps) {
  return (
    <div className="inline-flex h-8 shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--bg)]">
      <button
        type="button"
        onClick={() => onChange(-step)}
        aria-label={`Уменьшить ${itemName}`}
        className="inline-flex h-full w-8 items-center justify-center rounded-l-[5px] text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
      >
        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <span className="w-24 border-x border-[var(--border)] px-2 text-center text-[13px] font-medium tabular-nums whitespace-nowrap text-[var(--ink)]">
        {unit ? `${quantity} ${unit}` : quantity}
      </span>
      <button
        type="button"
        onClick={() => onChange(step)}
        aria-label={`Увеличить ${itemName}`}
        className="inline-flex h-full w-8 items-center justify-center rounded-r-[5px] text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

interface ConfirmDeleteButtonProps {
  itemName: string;
  onConfirm: () => void;
  triggerLabel?: string;
  promptLabel?: string;
}

export function ConfirmDeleteButton({
  itemName,
  onConfirm,
  triggerLabel,
  promptLabel = "Удалить?",
}: ConfirmDeleteButtonProps) {
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <div className="inline-flex shrink-0 items-center gap-1.5">
        <span className="text-[12px] text-[var(--ink-muted)] whitespace-nowrap">
          {promptLabel}
        </span>
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
            onConfirm();
          }}
          className={btnDangerCompact}
        >
          Да
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className={btnGhostCompact}
        >
          Нет
        </button>
      </div>
    );
  }

  if (triggerLabel) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={btnGhostCompact}
        aria-label={`${triggerLabel} ${itemName}`}
      >
        {triggerLabel}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      aria-label={`Удалить ${itemName}`}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--danger-bg)] hover:text-[var(--danger-ink)] focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <Trash2 className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <p className="border-t border-[var(--border)] py-8 text-[13.5px] text-[var(--ink-muted)]">
      {message}
    </p>
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

export function CopyButton({
  value,
  label = "Копировать",
}: {
  value: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(value);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={btnSecondaryCompact}
    >
      {copied ? (
        <>
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Скопировано</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
