"use client";

import { PageHeader } from "@/components/layout/PageHeader";
import { PromptDetailsPanel } from "@/components/prompts/new/PromptDetailsPanel";
import { PromptEditorPanel } from "@/components/prompts/new/PromptEditorPanel";
import { useNewPromptForm } from "@/hooks/useNewPromptForm";

export default function NewPromptPage() {
  const form = useNewPromptForm();

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader title="New Prompt" description="Create a new prompt in your library" />

      {form.submitError && (
        <div role="alert" className="mb-4 px-4 py-2.5 rounded border text-[12px] border-destructive/40 bg-destructive/10 text-destructive">
          {form.submitError}
        </div>
      )}

      <div className="flex flex-col gap-5 lg:flex-row lg:h-[calc(100vh-160px)]">
        <PromptDetailsPanel form={form} />
        <PromptEditorPanel form={form} />
      </div>
    </div>
  );
}
