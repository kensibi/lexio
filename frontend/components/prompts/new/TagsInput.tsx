import { X } from "lucide-react";
import { Input } from "@/components/ui/input";

interface TagsInputProps {
  tags: string[];
  value: string;
  onValueChange: (v: string) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onRemove: (tag: string) => void;
}

export function TagsInput({ tags, value, onValueChange, onKeyDown, onRemove }: TagsInputProps) {
  return (
    <div>
      <div className="flex flex-wrap gap-1 mb-1.5">
        {tags.map(t => (
          <span key={t} className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-muted text-foreground">
            {t}
            <button type="button" aria-label={`Remove tag ${t}`} onClick={() => onRemove(t)}>
              <X className="w-2.5 h-2.5 text-muted-foreground" />
            </button>
          </span>
        ))}
      </div>
      <Input
        value={value}
        onChange={e => onValueChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Type tag and press Enter"
        className="h-8 text-[12px]"
      />
    </div>
  );
}
