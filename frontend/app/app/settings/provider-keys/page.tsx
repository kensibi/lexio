"use client";

import { useState, useEffect } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, ShieldCheck } from "lucide-react";
import { callFunction } from "@/lib/api";

const PROVIDERS = [
  { id: "anthropic", label: "Anthropic", hint: "sk-ant-…" },
  { id: "openai",    label: "OpenAI",    hint: "sk-…" },
  { id: "google",    label: "Google",    hint: "AIza…" },
  { id: "groq",      label: "Groq",      hint: "gsk_…" },
  { id: "deepseek",  label: "DeepSeek",  hint: "sk-…" },
] as const;

type ProviderId = typeof PROVIDERS[number]["id"];

interface Credential {
  provider: ProviderId;
  created_at: string;
}

export default function ProviderKeysPage() {
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>("anthropic");
  const [plaintextKey, setPlaintextKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ProviderId | null>(null);

  useEffect(() => {
    callFunction<{ credentials: Credential[] }>("dashboard/provider-keys", undefined, "GET")
      .then(({ credentials: creds }) => setCredentials(creds))
      .catch((e: Error) => setLoadError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function handleSave() {
    if (!plaintextKey.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await callFunction("dashboard/provider-keys", { provider: selectedProvider, plaintext_key: plaintextKey });
      setCredentials((prev) => {
        const filtered = prev.filter((c) => c.provider !== selectedProvider);
        return [...filtered, { provider: selectedProvider, created_at: new Date().toISOString() }];
      });
      setShowAddModal(false);
      setPlaintextKey("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleRevoke(provider: ProviderId) {
    try {
      await callFunction(`dashboard/provider-keys/${provider}`, undefined, "DELETE");
      setCredentials((prev) => prev.filter((c) => c.provider !== provider));
    } catch { /* best effort */ }
    setRevokeTarget(null);
  }

  const registeredProviders = new Set(credentials.map((c) => c.provider));

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader
        title="Provider Keys"
        description="Register your own LLM provider API keys — Lexio will use them instead of platform keys"
        action={
          <Button
            onClick={() => { setError(null); setPlaintextKey(""); setShowAddModal(true); }}
            className="h-8 text-[12px] text-white gap-1.5"
            style={{ background: "#8b5cf6" }}
          >
            <Plus className="w-3.5 h-3.5" /> Add provider key
          </Button>
        }
      />

      {loadError && (
        <p className="mb-4 text-[12px] px-4 py-2.5 rounded border" style={{ borderColor: "#4a2020", background: "rgba(204,75,75,0.08)", color: "#cc4b4b" }}>
          {loadError.includes("403") || loadError.toLowerCase().includes("permission")
            ? "Your account does not have permission to manage provider keys."
            : `Failed to load provider keys: ${loadError}`}
        </p>
      )}

      <div className="card-base overflow-x-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-5 h-5 border-2 border-[#8b5cf6] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                {["Provider", "Status", "Registered", ""].map((h) => (
                  <th key={h} className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wide" style={{ color: "#606080" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PROVIDERS.map((p, i) => {
                const cred = credentials.find((c) => c.provider === p.id);
                return (
                  <tr key={p.id} className="border-b" style={{ borderColor: "rgba(255,255,255,0.04)", background: i % 2 === 0 ? "transparent" : "rgba(14,15,26,0.4)" }}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-3.5 h-3.5 flex-shrink-0" style={{ color: cred ? "#22c55e" : "#404040" }} />
                        <span className="text-[12px] font-medium" style={{ color: "#d0d0f0" }}>{p.label}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {cred ? (
                        <span className="text-[11px] px-2 py-0.5 rounded-full font-medium" style={{ background: "rgba(34,197,94,0.1)", color: "#22c55e" }}>
                          Registered
                        </span>
                      ) : (
                        <span className="text-[11px]" style={{ color: "#5a5a7a" }}>Not set</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[11px]" style={{ color: "#7878a0" }}>
                      {cred ? new Date(cred.created_at).toLocaleDateString() : "—"}
                    </td>
                    <td className="px-4 py-3">
                      {cred ? (
                        <Button
                          variant="outline"
                          onClick={() => setRevokeTarget(p.id)}
                          className="h-7 text-[11px] gap-1.5"
                          style={{ borderColor: "#4a2020", color: "#cc4b4b" }}
                        >
                          <Trash2 className="w-3 h-3" /> Remove
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          onClick={() => { setSelectedProvider(p.id); setError(null); setPlaintextKey(""); setShowAddModal(true); }}
                          className="h-7 text-[11px]"
                          style={{ borderColor: "rgba(255,255,255,0.06)", color: "#7878a0" }}
                        >
                          Add key
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Add key modal */}
      <Dialog open={showAddModal} onOpenChange={setShowAddModal}>
        <DialogContent className="max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="text-[15px]">Add Provider Key</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {error && (
              <p className="text-[12px] px-3 py-2 rounded" style={{ color: "#cc4b4b", background: "rgba(204,75,75,0.08)" }}>{error}</p>
            )}
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#a0a0a0" }}>Provider</Label>
              <div className="flex gap-2">
                {PROVIDERS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setSelectedProvider(p.id)}
                    className="flex-1 py-2 text-[12px] rounded border transition-colors"
                    style={{
                      borderColor: selectedProvider === p.id ? "#8b5cf6" : "rgba(255,255,255,0.06)",
                      background: selectedProvider === p.id ? "rgba(139,92,246,0.08)" : "rgba(255,255,255,0.04)",
                      color: selectedProvider === p.id ? "#a78bfa" : "#7878a0",
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#a0a0a0" }}>
                API Key
              </Label>
              <Input
                type="password"
                value={plaintextKey}
                onChange={(e) => setPlaintextKey(e.target.value)}
                placeholder={PROVIDERS.find((p) => p.id === selectedProvider)?.hint ?? ""}
                className="h-8 text-[12px] font-mono"
                style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#d0d0f0" }}
              />
              <p className="text-[11px] mt-1.5" style={{ color: "#606080" }}>
                Stored encrypted — never visible after saving.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAddModal(false)} className="h-8 text-[12px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "#c0c0e0" }}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving || !plaintextKey.trim()} className="h-8 text-[12px] text-white" style={{ background: "#8b5cf6" }}>
              {saving ? "Saving…" : registeredProviders.has(selectedProvider) ? "Update key" : "Save key"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove confirmation */}
      <Dialog open={!!revokeTarget} onOpenChange={() => setRevokeTarget(null)}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader><DialogTitle className="text-[15px]">Remove Provider Key</DialogTitle></DialogHeader>
          <p className="text-[12px]" style={{ color: "#a0a0a0" }}>
            Removing this key means Lexio will fall back to the platform key for{" "}
            <span className="font-medium" style={{ color: "#e0e0e0" }}>
              {PROVIDERS.find((p) => p.id === revokeTarget)?.label}
            </span>. This cannot be undone.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)} className="h-8 text-[12px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "#c0c0e0" }}>Cancel</Button>
            <Button onClick={() => revokeTarget && handleRevoke(revokeTarget)} className="h-8 text-[12px] text-white" style={{ background: "#cc4b4b" }}>Remove</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
