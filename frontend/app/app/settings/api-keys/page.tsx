"use client";

import { useState, useEffect } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from "@/components/ui/dialog";
import { Copy, Check, Plus, Trash2, Key } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { ApiKey } from "@/types";

type Scope = "read" | "write" | "admin" | "promote";

const scopeStyle: Record<Scope, string> = {
  read:  "bg-[#1a1030] text-[#a78bfa] border-0",
  write: "bg-[#160d2e] text-[#8b5cf6] border-0",
  admin: "bg-[#2d2510] text-[#f59e0b] border-0",
  promote: "bg-[#0d2a25] text-[#00d4a8] border-0",
};

const scopeHint: Partial<Record<Scope, string>> = {
  admin: "(implies write)",
  promote: "(can change which version is live)",
};

type PromptOption = { id: string; slug: string; name: string };

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [showGenModal, setShowGenModal] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [newKeyValue, setNewKeyValue] = useState("");
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState(60);
  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<Set<Scope>>(new Set(["read"]));
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<PromptOption[]>([]);
  const [restrictToPrompts, setRestrictToPrompts] = useState(false);
  const [allowedPromptIds, setAllowedPromptIds] = useState<Set<string>>(new Set());

  // A prompt restriction is only enforced on promotion, so it is offered only for keys that
  // can promote but cannot write or administer (the backend rejects any other combination).
  const canRestrict = selectedScopes.has("promote") && !selectedScopes.has("write") && !selectedScopes.has("admin");
  const restricting = restrictToPrompts && canRestrict;

  useEffect(() => {
    const supabase = createClient();
    supabase.schema("api" as never).from("my_api_keys").select("*").order("created_at", { ascending: false })
      .then(({ data }) => { setKeys((data ?? []) as ApiKey[]); setLoading(false); });
    supabase.schema("api" as never).from("my_prompts").select("id, slug, name").order("slug", { ascending: true })
      .then(({ data }) => setPrompts((data ?? []) as PromptOption[]));
  }, []);

  function togglePrompt(id: string) {
    setAllowedPromptIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleScope(s: Scope) {
    setSelectedScopes(prev => {
      const next = new Set(prev);
      if (s === "admin") {
        if (next.has("admin")) { next.delete("admin"); next.delete("write"); }
        else { next.add("admin"); next.add("write"); }
      } else {
        if (next.has(s)) next.delete(s); else next.add(s);
      }
      return next;
    });
  }

  async function handleGenerate() {
    if (!keyName) return;
    setGenerating(true);
    setError(null);
    try {
      const result = await callFunction<{ id: string; name: string; key_prefix: string; scopes: string[]; allowed_prompt_ids: string[] | null; byok_provider: null; is_byok: boolean; last_used_at: null; expires_at: null; created_at: string; raw_key: string }>(
        "dashboard/keys",
        {
          name: keyName,
          scopes: [...selectedScopes],
          ...(restricting ? { allowed_prompt_ids: [...allowedPromptIds] } : {}),
        },
      );
      setNewKeyValue(result.raw_key);
      setShowGenModal(false);
      setShowKeyModal(true);
      setCountdown(60);
      const timer = setInterval(() => {
        setCountdown(prev => { if (prev <= 1) { clearInterval(timer); return 0; } return prev - 1; });
      }, 1000);
      setKeys(prev => [{ ...result, key_prefix: result.key_prefix } as ApiKey, ...prev]);
      setKeyName("");
      setSelectedScopes(new Set(["read"]));
      setRestrictToPrompts(false);
      setAllowedPromptIds(new Set());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopy() {
    await navigator.clipboard.writeText(newKeyValue);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleRevoke(id: string) {
    setRevokeError(null);
    try {
      await callFunction(`dashboard/keys/${id}`, undefined, "DELETE");
      setKeys(prev => prev.filter(k => k.id !== id));
      setRevokeTarget(null);
    } catch (e) {
      setRevokeError((e as Error).message || "Failed to revoke key");
    }
  }

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader
        title="API Keys"
        description="Manage keys for programmatic access and SDK authentication"
        action={
          <Button
            onClick={() => setShowGenModal(true)}
            className="h-8 text-[12px] text-white gap-1.5"
            style={{ background: "#8b5cf6" }}
          >
            <Plus className="w-3.5 h-3.5" /> Generate new key
          </Button>
        }
      />

      <div className="card-base overflow-x-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-5 h-5 border-2 border-[#8b5cf6] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : keys.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16">
            <Key className="w-8 h-8 mb-3" style={{ color: "#3a3a5a" }} />
            <p className="text-[13px] font-medium" style={{ color: "#d0d0f0" }}>No API keys</p>
            <p className="text-[12px]" style={{ color: "#606080" }}>Generate a key to access the Lexio API and SDK</p>
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                {["Name", "Prefix", "Scopes", "Last used", "Created", ""].map(h => (
                  <th key={h} className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wide" style={{ color: "#606080" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {keys.map((k, i) => (
                <tr key={k.id} className="border-b" style={{ borderColor: "rgba(255,255,255,0.04)", background: i % 2 === 0 ? "transparent" : "rgba(14,15,26,0.4)" }}>
                  <td className="px-4 py-3 text-[12px] font-medium" style={{ color: "#d0d0f0" }}>{k.name}</td>
                  <td className="px-4 py-3 text-[11px] font-mono" style={{ color: "#7878a0" }}>{k.key_prefix}•••</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1 flex-wrap">
                      {(k.scopes ?? []).map(s => <Badge key={s} className={`text-[10px] px-1.5 py-0 ${scopeStyle[s as Scope] ?? ""}`}>{s}</Badge>)}
                      {k.allowed_prompt_ids && k.allowed_prompt_ids.length > 0 && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0" style={{ borderColor: "rgba(255,255,255,0.12)", color: "#a0a0c0" }}>
                          {k.allowed_prompt_ids.length} prompt{k.allowed_prompt_ids.length === 1 ? "" : "s"}
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[11px]" style={{ color: "#7878a0" }}>{k.last_used_at ? new Date(k.last_used_at).toLocaleDateString() : "Never"}</td>
                  <td className="px-4 py-3 text-[11px]" style={{ color: "#7878a0" }}>{new Date(k.created_at).toLocaleDateString()}</td>
                  <td className="px-4 py-3">
                    <Button
                      variant="outline"
                      onClick={() => { setRevokeError(null); setRevokeTarget(k.id); }}
                      className="h-7 text-[11px] gap-1.5"
                      style={{ borderColor: "#4a2020", color: "#cc4b4b" }}
                    >
                      <Trash2 className="w-3 h-3" /> Revoke
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Generate key modal */}
      <Dialog open={showGenModal} onOpenChange={setShowGenModal}>
        <DialogContent className="max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="text-[15px]">Generate API Key</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {error && <p className="text-[12px] px-3 py-2 rounded" style={{ color: "#cc4b4b", background: "rgba(204,75,75,0.08)" }}>{error}</p>}
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#a0a0a0" }}>Key name</Label>
              <Input value={keyName} onChange={e => setKeyName(e.target.value)} placeholder="e.g. Production, CI/CD"
                className="h-8 text-[12px]" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#d0d0f0" }} />
            </div>
            <div>
              <Label className="text-[12px] font-medium mb-2 block" style={{ color: "#a0a0a0" }}>Scopes</Label>
              <div className="space-y-2">
                {(["read", "write", "admin", "promote"] as Scope[]).map(s => (
                  <label key={s} className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={selectedScopes.has(s)} onChange={() => toggleScope(s)} className="w-3.5 h-3.5 accent-[#8b5cf6]" />
                    <span className="text-[12px] capitalize" style={{ color: "#c0c0c0" }}>{s}</span>
                    {scopeHint[s] && <span className="text-[10px]" style={{ color: "#606060" }}>{scopeHint[s]}</span>}
                  </label>
                ))}
              </div>
            </div>
            {selectedScopes.has("promote") && (
              <div>
                <Label className="text-[12px] font-medium mb-2 block" style={{ color: "#a0a0a0" }}>Prompts this key can promote</Label>
                {canRestrict ? (
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={restrictToPrompts} onChange={e => setRestrictToPrompts(e.target.checked)} className="w-3.5 h-3.5 accent-[#8b5cf6]" />
                      <span className="text-[12px]" style={{ color: "#c0c0c0" }}>Restrict to specific prompts</span>
                    </label>
                    {restricting && (
                      <div className="max-h-40 overflow-y-auto rounded border p-2 space-y-1.5" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                        {prompts.length === 0 && <p className="text-[11px]" style={{ color: "#606060" }}>No prompts yet.</p>}
                        {prompts.map(p => (
                          <label key={p.id} className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={allowedPromptIds.has(p.id)} onChange={() => togglePrompt(p.id)} className="w-3.5 h-3.5 accent-[#8b5cf6]" />
                            <span className="text-[12px] font-mono" style={{ color: "#c0c0c0" }}>{p.slug}</span>
                          </label>
                        ))}
                      </div>
                    )}
                    {restricting && allowedPromptIds.size === 0 && (
                      <p className="text-[11px]" style={{ color: "#cc4b4b" }}>Select at least one prompt.</p>
                    )}
                    {!restrictToPrompts && (
                      <p className="text-[11px]" style={{ color: "#606060" }}>Without a restriction this key can promote every prompt in your organisation.</p>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px]" style={{ color: "#606060" }}>
                    This key can promote every prompt in your organisation. To limit it to specific prompts, remove the write and admin scopes.
                  </p>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowGenModal(false)} className="h-8 text-[12px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "#c0c0e0" }}>Cancel</Button>
            <Button onClick={handleGenerate} disabled={generating || !keyName || (restricting && allowedPromptIds.size === 0)} className="h-8 text-[12px] text-white" style={{ background: "#8b5cf6" }}>
              {generating ? "Generating…" : "Generate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Key display modal */}
      <Dialog open={showKeyModal} onOpenChange={open => { if (!open && countdown === 0) setShowKeyModal(false); }}>
        <DialogContent className="max-w-[440px]">
          <DialogHeader><DialogTitle className="text-[15px]">Your API Key</DialogTitle></DialogHeader>
          <div className="py-2 space-y-3">
            <div className="p-3 rounded border flex items-center gap-2" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)" }}>
              <code className="text-[11px] font-mono flex-1 break-all" style={{ color: "#e0e0e0" }}>{newKeyValue}</code>
              <Button onClick={handleCopy} variant="outline" className="h-7 w-7 p-0 flex-shrink-0" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                {copied ? <Check className="w-3.5 h-3.5" style={{ color: "#8b5cf6" }} /> : <Copy className="w-3.5 h-3.5" style={{ color: "#7878a0" }} />}
              </Button>
            </div>
            <p className="text-[11px] flex items-center gap-1.5" style={{ color: "#cc4b4b" }}>
              <span className="w-2 h-2 rounded-full pulse-dot" style={{ background: "#cc4b4b" }} />
              This key will not be shown again. Copy it now.
              {countdown > 0 && <span className="ml-auto" style={{ color: "#606060" }}>{countdown}s</span>}
            </p>
          </div>
          <DialogFooter>
            <Button onClick={() => setShowKeyModal(false)} disabled={!copied && countdown > 0} className="h-8 text-[12px] text-white" style={{ background: "#8b5cf6" }}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke confirmation */}
      <Dialog open={!!revokeTarget} onOpenChange={() => setRevokeTarget(null)}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader><DialogTitle className="text-[15px]">Revoke API Key</DialogTitle></DialogHeader>
          <p className="text-[12px]" style={{ color: "#a0a0a0" }}>This key will stop working immediately. Any services using it will lose access. This cannot be undone.</p>
          {revokeError && <p className="text-[12px] px-3 py-2 rounded" style={{ color: "#cc4b4b", background: "rgba(204,75,75,0.08)" }}>{revokeError}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)} className="h-8 text-[12px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "#c0c0e0" }}>Cancel</Button>
            <Button onClick={() => revokeTarget && handleRevoke(revokeTarget)} className="h-8 text-[12px] text-white" style={{ background: "#cc4b4b" }}>Revoke key</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
