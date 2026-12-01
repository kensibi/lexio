import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PromptEditor } from "@/components/prompts/PromptEditor";
import type { NewPromptForm } from "@/hooks/useNewPromptForm";

export function PromptEditorPanel({ form }: { form: NewPromptForm }) {
  const { errors } = form;
  return (
    <div className="flex-1 flex flex-col min-w-0 space-y-3">
      <div className="card-base flex flex-col">
        <button
          type="button"
          onClick={form.toggleSystemCollapsed}
          aria-expanded={!form.systemCollapsed}
          className="flex items-center justify-between px-4 py-2.5 border-b border-border transition-colors hover:bg-muted"
        >
          <span className="text-[12px] font-semibold text-foreground">System Prompt</span>
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <span>optional</span>
            {form.systemCollapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </div>
        </button>
        {!form.systemCollapsed && (
          <div className="p-3">
            <PromptEditor ariaLabel="System prompt" value={form.systemPrompt} onChange={form.setSystemPrompt} placeholder="You are a helpful assistant..." minHeight={120} />
          </div>
        )}
      </div>

      <div className="card-base flex flex-col flex-1">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-border">
          <span className="text-[12px] font-semibold text-foreground">User Prompt</span>
          <span className="text-[10px] text-muted-foreground">Use {"{{variable}}"} for dynamic values</span>
        </div>
        <div className="p-3 flex-1">
          <PromptEditor value={form.userPrompt} onChange={form.setUserPrompt} placeholder={"Help me with {{task}}. Context: {{context}}"} minHeight={240}
            ariaLabel="User prompt" ariaInvalid={!!errors.userPrompt} ariaDescribedBy={errors.userPrompt ? "user-prompt-error" : undefined}
            onBlur={() => form.touch("userPrompt")} />
          {errors.userPrompt && <p id="user-prompt-error" role="alert" className="text-[11px] mt-1 text-destructive">{errors.userPrompt}</p>}
        </div>
        <div className="px-4 py-2 border-t border-border flex items-center justify-between">
          <span className="text-[10px] text-muted-foreground">
            {form.charCount.toLocaleString()} chars · ~{form.estTokens.toLocaleString()} tokens
          </span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={form.cancel} className="h-7 text-[12px]">Cancel</Button>
            <Button onClick={form.save} disabled={form.saving} className="h-7 text-[12px]">
              {form.saving ? "Saving…" : "Save as Draft"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
