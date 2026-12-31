import { vi } from "vitest";

export interface FakeMonacoModel {
  getValue: () => string;
  setValue: (next: string) => void;
  getLineCount: () => number;
  getLineContent: (lineNumber: number) => string;
  getFullModelRange: () => {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
  };
  updateOptions: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  _onChange: (fn: () => void) => { dispose: () => void };
  _applyEdit: (text: string) => void;
}

export function createFakeMonacoModule() {
  const createModel = vi.fn((initial: string): FakeMonacoModel => {
    let value = initial;
    const listeners = new Set<() => void>();
    const emit = () => {
      for (const fn of listeners) fn();
    };
    return {
      getValue: () => value,
      setValue: (next: string) => {
        value = next;
        emit();
      },
      getLineCount: () => value.split("\n").length,
      getLineContent: (lineNumber: number) => value.split("\n")[lineNumber - 1] ?? "",
      getFullModelRange: () => {
        const lines = value.split("\n");
        return {
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: lines.length,
          endColumn: (lines[lines.length - 1]?.length ?? 0) + 1,
        };
      },
      updateOptions: vi.fn(),
      dispose: vi.fn(),
      _onChange: (fn: () => void) => {
        listeners.add(fn);
        return { dispose: () => listeners.delete(fn) };
      },
      _applyEdit: (text: string) => {
        value = text;
        emit();
      },
    };
  });

  const create = vi.fn(
    (host: HTMLElement | undefined, options: { model?: FakeMonacoModel } = {}) => {
      const model = options.model ?? createModel("");
      let textarea: HTMLTextAreaElement | null = null;
      if (host) {
        textarea = document.createElement("textarea");
        textarea.className = "fake-monaco-input";
        textarea.value = model.getValue();
        textarea.addEventListener("input", () => {
          model._applyEdit(textarea!.value);
        });
        host.innerHTML = "";
        host.appendChild(textarea);
      }
      return {
        getContentHeight: () => Math.max(44, model.getLineCount() * 22 + 16),
        getLayoutInfo: () => ({ contentLeft: 44 }),
        getSelection: () => model.getFullModelRange(),
        layout: vi.fn(),
        updateOptions: vi.fn(),
        focus: vi.fn(),
        pushUndoStop: vi.fn(),
        executeEdits: (_source: string, edits: Array<{ text: string }>) => {
          const next = edits[0]?.text ?? "";
          if (textarea) textarea.value = next;
          model._applyEdit(next);
          return true;
        },
        onDidChangeModelContent: (cb: () => void) => model._onChange(cb),
        onDidChangeCursorPosition: () => ({ dispose: vi.fn() }),
        onDidContentSizeChange: () => ({ dispose: vi.fn() }),
        onDidLayoutChange: () => ({ dispose: vi.fn() }),
        onDidFocusEditorText: () => ({ dispose: vi.fn() }),
        onDidBlurEditorText: () => ({ dispose: vi.fn() }),
        dispose: vi.fn(() => {
          textarea?.remove();
        }),
      };
    },
  );

  return {
    monaco: {
      editor: {
        setTheme: vi.fn(),
        remeasureFonts: vi.fn(),
        colorize: vi.fn(async (text: string) =>
          text
            .split("\n")
            .map((line) => `<span class="mtk1">${line.replace(/</g, "&lt;")}</span><br/>`)
            .join(""),
        ),
        createModel,
        create,
      },
    },
  };
}
