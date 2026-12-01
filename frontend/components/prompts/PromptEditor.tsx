"use client";

import { useEffect, useRef, useState } from "react";

interface PromptEditorProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  minHeight?: number;
  id?: string;
  ariaLabel?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  onBlur?: () => void;
}

function highlightVariables(text: string): string {
  return text.replace(
    /\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g,
    '<mark class="var-highlight">{{$1}}</mark>'
  );
}

export function PromptEditor({
  value, onChange, placeholder, minHeight = 160, id, ariaLabel, ariaInvalid, ariaDescribedBy, onBlur,
}: PromptEditorProps) {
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

  const boxStyle = { minHeight };

  return (
    <div className="relative">
      <div
        ref={editRef}
        id={id}
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        contentEditable
        suppressContentEditableWarning
        onInput={syncHighlights}
        onFocus={() => setIsFocused(true)}
        onBlur={() => { setIsFocused(false); onBlur?.(); }}
        data-placeholder={placeholder}
        style={boxStyle}
        className={`font-mono text-[12px] leading-relaxed p-3 rounded-[4px] outline-none transition-colors whitespace-pre-wrap break-words text-foreground bg-muted border empty:before:content-[attr(data-placeholder)] empty:before:pointer-events-none empty:before:text-muted-foreground [&_.var-highlight]:rounded-[2px] [&_.var-highlight]:px-px [&_.var-highlight]:bg-primary/15 [&_.var-highlight]:text-foreground ${
          ariaInvalid ? "border-destructive" : isFocused ? "border-primary ring-1 ring-primary/20" : "border-border"
        }`}
      />
    </div>
  );
}
