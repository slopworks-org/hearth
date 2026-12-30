import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { ChevronLeft, ChevronRight, ImagePlus, X } from "lucide-react";
import { api } from "../api";
import type { ImageAttachment } from "../types";
import { btnSecondaryCompact, labelClass } from "./ui";

const ACCEPTED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const ACCEPTED_EXTENSION_REGEX = /\.(jpe?g|png|webp|gif|avif)$/i;

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

function isSupportedImageFile(file: File): boolean {
  const mime = file.type.trim().toLowerCase();
  if (mime) {
    return ACCEPTED_MIME_TYPES.has(mime);
  }
  return ACCEPTED_EXTENSION_REGEX.test(file.name);
}

function normalizeImageFile(file: File): File {
  if (file.name && file.name.trim()) return file;
  const mime = file.type.trim().toLowerCase() || "image/png";
  const ext = EXT_BY_MIME[mime] ?? "png";
  return new File([file], `screenshot.${ext}`, { type: mime });
}

interface PhotoFieldProps {
  id: string;
  label: string;
  photos: ImageAttachment[];
  onChange: (next: ImageAttachment[]) => void;
  onOpenLightbox: (photos: ImageAttachment[], index: number) => void;
}

export function PhotoField({
  id,
  label,
  photos,
  onChange,
  onOpenLightbox,
}: PhotoFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const photosRef = useRef<ImageAttachment[]>(photos);
  const mountedRef = useRef(true);
  const [uploadCount, setUploadCount] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const uploading = uploadCount > 0;

  const uploadFiles = async (rawFiles: File[]) => {
    if (rawFiles.length === 0) return;

    const validFiles: File[] = [];
    let skippedUnsupported = false;
    for (const file of rawFiles) {
      if (isSupportedImageFile(file)) {
        validFiles.push(normalizeImageFile(file));
      } else {
        skippedUnsupported = true;
      }
    }

    if (validFiles.length === 0) {
      if (skippedUnsupported) {
        setError(
          "Поддерживаются только изображения JPEG, PNG, WebP, GIF или AVIF.",
        );
      }
      return;
    }

    setError(
      skippedUnsupported
        ? "Часть файлов пропущена. Поддерживаются только JPEG, PNG, WebP, GIF или AVIF."
        : null,
    );
    setUploadCount((count) => count + validFiles.length);

    for (const file of validFiles) {
      try {
        const attachment = await api.uploadImage(file);
        if (!mountedRef.current) return;
        const next = [...photosRef.current, attachment];
        photosRef.current = next;
        onChange(next);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error ? err.message : "Не удалось загрузить фото.",
        );
      } finally {
        if (mountedRef.current) {
          setUploadCount((count) => Math.max(0, count - 1));
        }
      }
    }
  };

  const handleRemove = (attachmentId: string) => {
    const next = photosRef.current.filter((photo) => photo.id !== attachmentId);
    photosRef.current = next;
    onChange(next);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    void uploadFiles(files);
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!Array.from(e.dataTransfer.types).includes("Files")) return;
    setIsDragging(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (Array.from(e.dataTransfer.types).includes("Files")) {
      e.dataTransfer.dropEffect = "copy";
      if (!isDragging) setIsDragging(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    void uploadFiles(files);
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const pastedFiles: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind !== "file") continue;
      if (!item.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) pastedFiles.push(file);
    }
    if (pastedFiles.length === 0) return;
    e.preventDefault();
    void uploadFiles(pastedFiles);
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>

      {photos.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {photos.map((photo, idx) => (
            <div
              key={photo.id}
              className="relative aspect-square overflow-hidden rounded border border-[var(--border)] bg-[var(--bg-subtle)]"
            >
              <button
                type="button"
                onClick={() => onOpenLightbox(photos, idx)}
                aria-label={`Открыть фото: ${photo.filename}`}
                className="block h-full w-full focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
              >
                <img
                  src={photo.url}
                  alt={photo.filename}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </button>
              <button
                type="button"
                onClick={() => handleRemove(photo.id)}
                aria-label="Удалить фото"
                className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border)] bg-[var(--bg)]/90 text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-1"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div
        tabIndex={0}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onPaste={handlePaste}
        className={`flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed px-3 py-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 ${
          isDragging
            ? "border-[var(--ink)] bg-[var(--bg-hover)]"
            : "border-[var(--border-strong)] bg-[var(--bg-subtle)]"
        }`}
      >
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          multiple
          onChange={handleFileInputChange}
          className="sr-only"
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className={btnSecondaryCompact}
        >
          <ImagePlus className="h-4 w-4" aria-hidden="true" />
          <span>Добавить фото</span>
        </button>
        {uploading ? (
          <span role="status" className="text-[12px] text-[var(--ink-muted)]">
            Загрузка...
          </span>
        ) : (
          <span className="text-[12px] text-[var(--ink-muted)]">
            Перетащите или вставьте
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="text-[12.5px] text-[var(--danger-ink)]">
          {error}
        </p>
      )}
    </div>
  );
}

interface PhotoLightboxProps {
  photos: ImageAttachment[];
  index: number;
  onIndexChange: (nextIndex: number) => void;
  onClose: () => void;
}

export function PhotoLightbox({
  photos,
  index,
  onIndexChange,
  onClose,
}: PhotoLightboxProps) {
  const count = photos.length;
  const safeIndex = count > 0 ? ((index % count) + count) % count : 0;
  const activePhoto = photos[safeIndex];

  useEffect(() => {
    if (count === 0) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (count > 1 && e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        onIndexChange((safeIndex - 1 + count) % count);
        return;
      }
      if (count > 1 && e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        onIndexChange((safeIndex + 1) % count);
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [count, safeIndex, onIndexChange, onClose]);

  if (!activePhoto) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр фото"
      className="fixed inset-0 z-50 flex flex-col bg-black/85"
    >
      <div className="flex shrink-0 items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="truncate text-[13.5px] font-medium text-white">
            {activePhoto.filename}
          </span>
          <span className="shrink-0 text-[13px] tabular-nums whitespace-nowrap text-white/75">
            {safeIndex + 1} / {count}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть просмотр"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/85 transition-colors duration-150 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center p-4 sm:p-6"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {count > 1 && (
          <button
            type="button"
            onClick={() => onIndexChange((safeIndex - 1 + count) % count)}
            aria-label="Предыдущее фото"
            className="absolute left-3 top-1/2 z-10 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md border border-white/15 bg-black/50 text-white transition-colors duration-150 hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:left-5"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        <img
          src={activePhoto.url}
          alt={activePhoto.filename}
          className="max-h-[84vh] max-w-[92vw] rounded-sm object-contain"
        />

        {count > 1 && (
          <button
            type="button"
            onClick={() => onIndexChange((safeIndex + 1) % count)}
            aria-label="Следующее фото"
            className="absolute right-3 top-1/2 z-10 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md border border-white/15 bg-black/50 text-white transition-colors duration-150 hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:right-5"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
