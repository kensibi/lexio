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
    const range = sel?.rangeCount ? sel.getRangeAt(0) : null;

    const plain = editRef.current.innerText;
    editRef.current.innerHTML = highlightVariables(
      plain.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    );

    // Restore cursor to end (simple approach)
    if (range && sel && isFocused) {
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
  }, []);

  return (
    <div className="relative">
      <style>{`
        .var-highlight {
          background: #fef08a;
          color: #713f12;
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
        className={`font-mono text-[12px] text-[#374151] leading-relaxed p-3 border rounded-[4px] outline-none transition-colors resize-none whitespace-pre-wrap break-words focus:border-[#3ecf8e] ${
          isFocused ? "border-[#3ecf8e] ring-1 ring-[#3ecf8e]/20" : "border-[#d1d5db]"
        } empty:before:content-[attr(data-placeholder)] empty:before:text-[#9ca3af] empty:before:pointer-events-none`}
        style={{ minHeight, fontFamily: "var(--font-jetbrains), monospace" }}
      />
    </div>
  );
}
