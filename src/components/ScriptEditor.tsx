import { useEffect, useMemo, useRef, useState } from "react";
import type * as Monaco from "monaco-editor";
import { buildCollectionDts } from "../scriptTypesDts";
import type { Collection } from "../types";

export interface ScriptEditorProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  collection: Collection;
  allCollections: Collection[];
  scriptKey?: string;
  onSave?: () => void;
  onTest?: () => void;
  ariaLabel?: string;
  className?: string;
}

const EXTRA_LIB_URI_STRING = "file:///hearth-script.d.ts";
const LIGHT_THEME_NAME = "hearth-light";
const DARK_THEME_NAME = "hearth-dark";

let nextModelId = 1;
let monacoLoadPromise: Promise<typeof Monaco> | null = null;
let themesRegistered = false;
let compilerConfigured = false;

function getHearthMonacoTheme():
  typeof LIGHT_THEME_NAME | typeof DARK_THEME_NAME {
  if (
    typeof document !== "undefined" &&
    document.documentElement.dataset.theme === "dark"
  ) {
    return DARK_THEME_NAME;
  }
  return LIGHT_THEME_NAME;
}

function ensureMonacoEnvironment(): void {
  if (typeof window === "undefined") return;
  if (window.MonacoEnvironment?.getWorker) return;
  window.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
      if (label === "typescript" || label === "javascript") {
        return new Worker("/monaco-workers/ts.worker.js");
      }
      return new Worker("/monaco-workers/editor.worker.js");
    },
  };
}

function loadMonaco(): Promise<typeof Monaco> {
  ensureMonacoEnvironment();
  if (!monacoLoadPromise) {
    monacoLoadPromise = import("monaco-editor").catch((err: unknown) => {
      monacoLoadPromise = null;
      throw err;
    });
  }
  return monacoLoadPromise;
}

function ensureThemesRegistered(monaco: typeof Monaco): void {
  if (themesRegistered) return;
  themesRegistered = true;

  monaco.editor.defineTheme(LIGHT_THEME_NAME, {
    base: "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#f7f7f8",
      "editor.foreground": "#111113",
      "editor.lineHighlightBackground": "#efeff2",
      "editorLineNumber.foreground": "#8e8e9b",
      "editorLineNumber.activeForeground": "#111113",
      "editorCursor.foreground": "#111113",
      "editor.selectionBackground": "#e4e4e9",
      "editor.inactiveSelectionBackground": "#efeff2",
      "editorGutter.background": "#f7f7f8",
      "editorWidget.background": "#ffffff",
      "editorWidget.border": "#e4e4e9",
      "editorSuggestWidget.background": "#ffffff",
      "editorSuggestWidget.border": "#e4e4e9",
      "editorSuggestWidget.selectedBackground": "#efeff2",
      "editorSuggestWidget.foreground": "#111113",
      "editorSuggestWidget.highlightForeground": "#111113",
      "editorHoverWidget.background": "#ffffff",
      "editorHoverWidget.border": "#e4e4e9",
      focusBorder: "#d1d1d8",
      "scrollbarSlider.background": "#d1d1d866",
      "scrollbarSlider.hoverBackground": "#8e8e9b80",
      "scrollbarSlider.activeBackground": "#68687299",
    },
  });

  monaco.editor.defineTheme(DARK_THEME_NAME, {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#141418",
      "editor.foreground": "#f4f4f6",
      "editor.lineHighlightBackground": "#1d1d23",
      "editorLineNumber.foreground": "#686872",
      "editorLineNumber.activeForeground": "#f4f4f6",
      "editorCursor.foreground": "#f4f4f6",
      "editor.selectionBackground": "#34343f",
      "editor.inactiveSelectionBackground": "#26262e",
      "editorGutter.background": "#141418",
      "editorWidget.background": "#1d1d23",
      "editorWidget.border": "#26262e",
      "editorSuggestWidget.background": "#1d1d23",
      "editorSuggestWidget.border": "#26262e",
      "editorSuggestWidget.selectedBackground": "#26262e",
      "editorSuggestWidget.foreground": "#f4f4f6",
      "editorSuggestWidget.highlightForeground": "#f4f4f6",
      "editorHoverWidget.background": "#1d1d23",
      "editorHoverWidget.border": "#26262e",
      focusBorder: "#34343f",
      "scrollbarSlider.background": "#34343f80",
      "scrollbarSlider.hoverBackground": "#68687299",
      "scrollbarSlider.activeBackground": "#8e8e9baa",
    },
  });
}

function ensureTypeScriptDefaults(monaco: typeof Monaco): void {
  if (compilerConfigured) return;
  compilerConfigured = true;

  const tsDefaults = monaco.languages.typescript.typescriptDefaults;
  tsDefaults.setEagerModelSync(true);
  tsDefaults.setCompilerOptions({
    target: monaco.languages.typescript.ScriptTarget.ESNext,
    module: monaco.languages.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
    allowNonTsExtensions: true,
    strict: true,
    noEmit: true,
    lib: ["es2022"],
  });
  tsDefaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false,
  });
}

function applyExtraLib(monaco: typeof Monaco, dts: string): void {
  monaco.languages.typescript.typescriptDefaults.setExtraLibs([
    {
      content: dts,
      filePath: EXTRA_LIB_URI_STRING,
    },
  ]);
}

export function ScriptEditor({
  id,
  value,
  onChange,
  collection,
  allCollections,
  scriptKey,
  onSave,
  onTest,
  ariaLabel = "Код скрипта",
  className = "",
}: ScriptEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const modelRef = useRef<Monaco.editor.ITextModel | null>(null);

  const valueRef = useRef(value);
  const scriptKeyRef = useRef(scriptKey);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onTestRef = useRef(onTest);
  const isApplyingExternalRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const collectionDts = useMemo(() => {
    const mergedCollections = allCollections.map((c) =>
      c.id === collection.id ? collection : c,
    );
    return buildCollectionDts(collection, mergedCollections);
  }, [collection, allCollections]);

  const collectionDtsRef = useRef(collectionDts);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    onTestRef.current = onTest;
  }, [onTest]);

  useEffect(() => {
    collectionDtsRef.current = collectionDts;
    if (monacoRef.current) {
      applyExtraLib(monacoRef.current, collectionDts);
    }
  }, [collectionDts]);

  useEffect(() => {
    let cancelled = false;
    let contentDisposable: Monaco.IDisposable | null = null;
    let themeObserver: MutationObserver | null = null;

    const mountEditor = async () => {
      try {
        const monaco = await loadMonaco();
        if (cancelled || !containerRef.current) return;

        monacoRef.current = monaco;
        ensureThemesRegistered(monaco);
        ensureTypeScriptDefaults(monaco);
        applyExtraLib(monaco, collectionDtsRef.current);

        const modelUri = monaco.Uri.parse(
          `file:///hearth-script-${nextModelId++}.ts`,
        );
        const model = monaco.editor.createModel(
          valueRef.current,
          "typescript",
          modelUri,
        );
        modelRef.current = model;

        const initialTheme = getHearthMonacoTheme();
        monaco.editor.setTheme(initialTheme);

        const editor = monaco.editor.create(containerRef.current, {
          model,
          theme: initialTheme,
          ariaLabel,
          minimap: { enabled: false },
          fontSize: 13,
          lineHeight: 20,
          fontFamily:
            "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          tabSize: 2,
          insertSpaces: true,
          scrollBeyondLastLine: false,
          automaticLayout: true,
          padding: { top: 12, bottom: 12 },
          overviewRulerLanes: 0,
          overviewRulerBorder: false,
          renderLineHighlight: "line",
          wordWrap: "on",
          fixedOverflowWidgets: true,
          lineNumbersMinChars: 3,
          glyphMargin: false,
          scrollbar: {
            verticalScrollbarSize: 8,
            horizontalScrollbarSize: 8,
            useShadows: false,
          },
        });
        editorRef.current = editor;

        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
          onSaveRef.current?.();
        });

        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
          onTestRef.current?.();
        });

        contentDisposable = editor.onDidChangeModelContent(() => {
          if (isApplyingExternalRef.current) return;
          onChangeRef.current(editor.getValue());
        });

        themeObserver = new MutationObserver(() => {
          monaco.editor.setTheme(getHearthMonacoTheme());
        });
        themeObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-theme"],
        });

        setReady(true);
        setLoadError(null);
      } catch (err) {
        if (cancelled) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : "Не удалось загрузить редактор кода.",
        );
      }
    };

    void mountEditor();

    return () => {
      cancelled = true;
      themeObserver?.disconnect();
      contentDisposable?.dispose();
      editorRef.current?.dispose();
      editorRef.current = null;
      modelRef.current?.dispose();
      modelRef.current = null;
      monacoRef.current = null;
    };
  }, [ariaLabel, collection.id]);

  // Sync external value changes (e.g. switching scripts) without resetting cursor while typing
  useEffect(() => {
    const model = modelRef.current;
    const editor = editorRef.current;
    if (!model || !editor) {
      scriptKeyRef.current = scriptKey;
      return;
    }

    const keyChanged = scriptKeyRef.current !== scriptKey;
    scriptKeyRef.current = scriptKey;

    if (model.getValue() !== value) {
      isApplyingExternalRef.current = true;
      try {
        model.setValue(value);
        if (keyChanged) {
          editor.setPosition({ lineNumber: 1, column: 1 });
          editor.setScrollTop(0);
          editor.setScrollLeft(0);
        }
      } finally {
        isApplyingExternalRef.current = false;
      }
    } else if (keyChanged) {
      editor.setPosition({ lineNumber: 1, column: 1 });
      editor.setScrollTop(0);
      editor.setScrollLeft(0);
    }
  }, [value, scriptKey, ready]);

  if (loadError) {
    return (
      <div
        id={id}
        role="alert"
        className={`flex min-h-[320px] items-center justify-center rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 text-center text-[13px] text-[var(--danger-ink)] ${className}`}
      >
        {loadError}
      </div>
    );
  }

  return (
    <div
      id={id}
      className={`relative flex min-h-[320px] flex-col overflow-hidden rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] transition-colors duration-150 focus-within:border-[var(--ink-muted)] ${className}`}
    >
      {!ready && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 flex flex-col gap-2.5 bg-[var(--bg-subtle)] p-4"
        >
          <div className="h-3 w-2/5 rounded bg-[var(--bg-hover)]" />
          <div className="h-3 w-3/5 rounded bg-[var(--bg-hover)]" />
          <div className="h-3 w-1/2 rounded bg-[var(--bg-hover)]" />
          <div className="mt-2 h-3 w-4/5 rounded bg-[var(--bg-hover)]" />
          <div className="h-3 w-2/3 rounded bg-[var(--bg-hover)]" />
        </div>
      )}
      <div ref={containerRef} className="min-h-[320px] w-full flex-1" />
    </div>
  );
}
