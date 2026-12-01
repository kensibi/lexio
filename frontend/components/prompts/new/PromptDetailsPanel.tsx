import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { VariableSidebar } from "@/components/prompts/VariableSidebar";
import { TagsInput } from "@/components/prompts/new/TagsInput";
import type { NewPromptForm } from "@/hooks/useNewPromptForm";

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p id={id} className="text-[11px] mt-1 text-destructive">{message}</p>;
}

export function PromptDetailsPanel({ form }: { form: NewPromptForm }) {
  const { errors } = form;
  return (
    <div className="w-full lg:w-[300px] lg:flex-shrink-0 space-y-4 lg:overflow-y-auto">
      <div className="card-base p-4 space-y-4">
        <div>
          <Label htmlFor="prompt-name" className="text-[12px] font-medium mb-1.5 block text-muted-foreground">Name</Label>
          <Input
            id="prompt-name"
            value={form.name}
            onChange={e => form.setName(e.target.value)}
            onBlur={() => form.touch("name")}
            placeholder="Customer Support"
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? "prompt-name-error" : undefined}
            className="h-8 text-[12px]"
          />
          <FieldError id="prompt-name-error" message={errors.name} />
        </div>
        <div>
          <Label htmlFor="prompt-slug" className="text-[12px] font-medium mb-1.5 block text-muted-foreground">Slug</Label>
          <Input
            id="prompt-slug"
            value={form.slug}
            onChange={e => form.changeSlug(e.target.value)}
            onBlur={() => form.touch("slug")}
            placeholder="customer-support"
            aria-invalid={!!errors.slug}
            aria-describedby={errors.slug ? "prompt-slug-error" : undefined}
            className="h-8 text-[11px] font-mono"
          />
          <FieldError id="prompt-slug-error" message={errors.slug} />
          <p className="text-[10px] mt-1 text-muted-foreground">
            Used in SDK: <code className="font-mono">lexio.getPrompt(&quot;{form.slug || "your-slug"}&quot;)</code>
          </p>
        </div>
        <div>
          <Label htmlFor="prompt-description" className="text-[12px] font-medium mb-1.5 block text-muted-foreground">Description</Label>
          <Textarea
            id="prompt-description"
            value={form.description}
            onChange={e => form.setDescription(e.target.value)}
            placeholder="What does this prompt do?"
            className="text-[12px] resize-none"
            rows={3}
          />
        </div>
        <div>
          <Label className="text-[12px] font-medium mb-1.5 block text-muted-foreground">Tags</Label>
          <TagsInput
            tags={form.tags}
            value={form.tagsInput}
            onValueChange={form.setTagsInput}
            onKeyDown={form.addTag}
            onRemove={form.removeTag}
          />
        </div>
      </div>

      <div className="card-base overflow-hidden">
        <div className="px-4 py-2.5 border-b border-border flex items-center justify-between">
          <h3 className="text-[12px] font-semibold text-foreground">Variables</h3>
          <span className="text-[10px] text-muted-foreground">{form.variables.length} detected</span>
        </div>
        <VariableSidebar variables={form.variables} onChange={form.setOverrides} />
      </div>
    </div>
  );
}
