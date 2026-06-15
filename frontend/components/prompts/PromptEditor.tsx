"use client";

import { useEffect, useRef, useState } from "react";

interface PromptEditorProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  minHeight?: number;
}

function highlightVariables(text: string): string {
  return text.replace(
    /\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g,
    '<mark class="var-highlight">{{$1}}</mark>'
  );
}

export function PromptEditor({ value, onChange, placeholder, minHeight = 160 }: PromptEditorProps) {
  const editRef = useRef<HTMLDivElement>(null);
  const [isFocused, setIsFocused] = useState(false);

  function syncHighlights() {
    if (!editRef.current) return;
    const sel = window.getSelection();
    const plain = editRef.current.innerText;
    editRef.current.innerHTML = highlightVariables(
      plain.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    );

    if (sel && isFocused) {
      try {
        const newRange = document.createRange();
        const walker = document.createTreeWalker(editRef.current, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        let total = 0;
        while ((node = walker.nextNode())) {
          const len = node.textContent?.length ?? 0;
          if (total + len >= plain.length) {
            newRange.setStart(node, plain.length - total);
            newRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(newRange);
            break;
          }
          total += len;
        }
      } catch {}
    }
    onChange(plain);
  }

  useEffect(() => {
    if (editRef.current && editRef.current.innerText !== value) {
      editRef.current.innerHTML = highlightVariables(
        value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      );
    }
  }, [value]);

  return (
    <div className="relative">
      <style>{`
        .var-highlight {
          background: rgba(245,158,11,0.2);
          color: #f59e0b;
          border-radius: 2px;
          padding: 0 1px;
          font-style: normal;
        }
      `}</style>
      <div
        ref={editRef}
        contentEditable
        suppressContentEditableWarning
        onInput={syncHighlights}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        data-placeholder={placeholder}
        className={`font-mono text-[12px] leading-relaxed p-3 rounded-[4px] outline-none transition-colors whitespace-pre-wrap break-words empty:before:content-[attr(data-placeholder)] empty:before:pointer-events-none`}
        style={{
          minHeight,
          fontFamily: "var(--font-jetbrains), monospace",
          color: "#d0d0f0",
          background: "rgba(14,15,26,0.8)",
          border: `1px solid ${isFocused ? "#8b5cf6" : "rgba(255,255,255,0.06)"}`,
          boxShadow: isFocused ? "0 0 0 1px rgba(139,92,246,0.2)" : "none",
        }}
      />
      <style>{`
        [data-placeholder]:empty::before { color: #3a3a5a; }
      `}</style>
    </div>
  );
}
