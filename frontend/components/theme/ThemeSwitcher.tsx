"use client";

import { Check, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

const themes = [
  { value: "dark", label: "Dark mode", icon: Moon },
  { value: "light", label: "White mode", icon: Sun },
] as const;

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="py-1">
      <div className="px-3 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        Theme
      </div>
      {themes.map(item => {
        const Icon = item.icon;
        const active = theme === item.value;

        return (
          <DropdownMenuItem
            key={item.value}
            onClick={() => setTheme(item.value)}
            className="text-[13px] font-medium cursor-pointer py-2 px-3 focus:bg-sidebar-accent"
          >
            <Icon className="w-4 h-4 mr-2.5" />
            {item.label}
            {active && <Check className="ml-auto w-4 h-4 text-primary" />}
          </DropdownMenuItem>
        );
      })}
    </div>
  );
}
