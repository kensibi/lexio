"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { VariableDefinition } from "@/types";

interface VariableSidebarProps {
  variables: VariableDefinition[];
  onChange: (vars: VariableDefinition[]) => void;
}

export function VariableSidebar({ variables, onChange }: VariableSidebarProps) {
  if (variables.length === 0) {
    return (
      <div className="p-4 text-center">
        <p className="text-[11px] text-muted-foreground">
          Use <code className="px-1 rounded font-mono bg-primary/15 text-foreground">{"{{variable}}"}</code> in your prompt to define variables.
        </p>
      </div>
    );
  }

  function update(name: string, field: keyof VariableDefinition, value: string | boolean) {
    onChange(variables.map(v => v.name === name ? { ...v, [field]: value } : v));
  }

  return (
    <div className="p-3 space-y-3">
      <h4 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Variables ({variables.length})</h4>
      {variables.map(v => (
        <div key={v.name} className="rounded p-2.5 space-y-2 border border-border">
          <div className="flex items-center gap-2">
            <code className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-primary/15 text-foreground">
              {"{{"}{v.name}{"}}"}
            </code>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-[10px] mb-1 block text-muted-foreground">Type</Label>
              <Select value={v.type} onValueChange={val => update(v.name, "type", val as "string" | "number" | "boolean")}>
                <SelectTrigger className="h-7 text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="string" className="text-[11px]">String</SelectItem>
                  <SelectItem value="number" className="text-[11px]">Number</SelectItem>
                  <SelectItem value="boolean" className="text-[11px]">Boolean</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-[10px] mb-1 block text-muted-foreground">Default</Label>
              <Input
                value={v.default_value ?? ""}
                onChange={e => update(v.name, "default_value", e.target.value)}
                placeholder="optional"
                className="h-7 text-[11px]"
              />
            </div>
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={v.required}
              onChange={e => update(v.name, "required", e.target.checked)}
              className="w-3 h-3 accent-primary"
            />
            <span className="text-[11px] text-muted-foreground">Required</span>
          </label>
        </div>
      ))}
    </div>
  );
}
