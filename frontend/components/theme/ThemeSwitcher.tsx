"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();
  const isDark = theme !== "light";
  const Icon = isDark ? Sun : Moon;

  return (
    <DropdownMenuItem
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="text-[13px] font-medium cursor-pointer py-2 px-3 focus:bg-sidebar-accent"
    >
      <Icon className="w-4 h-4 mr-2.5" />
      {isDark ? "Switch to white mode" : "Switch to dark mode"}
    </DropdownMenuItem>
  );
}
