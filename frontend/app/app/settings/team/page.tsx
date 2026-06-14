"use client";

import { useState, useEffect } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from "@/components/ui/select";
import { UserPlus, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { Role, TeamMember, Organisation } from "@/types";

const roleStyle: Record<Role, string> = {
  owner:  "bg-[#0d1b3e] text-[#3b82f6] border-0",
  admin:  "bg-[#0d1a2d] text-[#60a5fa] border-0",
  member: "bg-[#2a2a2a] text-[#d4d4d8] border-0",
  viewer: "bg-[#1e1e1e] text-[#606060] border-0",
};

export default function TeamPage() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [org, setOrg] = useState<Organisation | null>(null);
  const [loading, setLoading] = useState(true);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("member");
  const [removing, setRemoving] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    Promise.all([
      supabase.schema("api" as never).from("my_team_members").select("*").order("joined_at"),
      supabase.schema("api" as never).from("my_organisation").select("*").single(),
    ]).then(([membersRes, orgRes]) => {
      setMembers((membersRes.data ?? []) as TeamMember[]);
      setOrg((orgRes.data ?? null) as Organisation | null);
      setLoading(false);
    });
  }, []);

  const isFreeTier = !org || org.plan === "free";

  async function handleInvite() {
    if (!inviteEmail) return;
    setSending(true);
    setError(null);
    try {
      await callFunction("manage-team", { action: "invite", email: inviteEmail, role: inviteRole });
      setMembers(prev => [...prev, {
        id: `pending-${Date.now()}`,
        email: inviteEmail,
        display_name: inviteEmail.split("@")[0],
        role: inviteRole,
        joined_at: new Date().toISOString(),
        last_login_at: null,
      }]);
      setShowInvite(false);
      setInviteEmail("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function handleRemove(id: string) {
    try {
      await callFunction("manage-team", { action: "remove", user_id: id });
      setMembers(prev => prev.filter(m => m.id !== id));
    } catch (e) {
      setError((e as Error).message);
    }
    setRemoving(null);
  }

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader
        title="Team"
        description="Manage team members and their access levels"
        action={
          <Button
            onClick={() => setShowInvite(true)}
            disabled={isFreeTier}
            title={isFreeTier ? "Team members require Pro plan" : undefined}
            className="h-8 text-[12px] text-white gap-1.5 disabled:opacity-50"
            style={{ background: "#3b82f6" }}
          >
            <UserPlus className="w-3.5 h-3.5" /> Invite member
          </Button>
        }
      />

      {isFreeTier && (
        <div className="mb-4 flex items-center justify-between px-4 py-2.5 rounded border text-[12px]" style={{ borderColor: "#4a3800", background: "rgba(245,158,11,0.08)", color: "#f59e0b" }}>
          <span>Team members require Pro plan.</span>
          <a href="/app/settings/billing" className="font-medium underline">Upgrade to add up to 3 members →</a>
        </div>
      )}

      {error && <p className="mb-4 text-[12px] px-3 py-2 rounded" style={{ color: "#cc4b4b", background: "rgba(204,75,75,0.08)" }}>{error}</p>}

      <div className="card-base overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-5 h-5 border-2 border-[#3b82f6] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b" style={{ borderColor: "#2d2d2d" }}>
                {["Member", "Role", "Joined", ""].map(h => (
                  <th key={h} className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wide" style={{ color: "#606060" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {members.map((m, i) => (
                <tr key={m.id} className="border-b" style={{ borderColor: "#252525", background: i % 2 === 0 ? "transparent" : "#1e1e1e" }}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <Avatar className="w-7 h-7">
                        <AvatarFallback className="text-[10px]" style={{ background: "rgba(59,130,246,0.1)", color: "#3b82f6" }}>
                          {(m.display_name ?? m.email).slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="text-[12px] font-medium" style={{ color: "#e0e0e0" }}>{m.display_name ?? m.email.split("@")[0]}</p>
                        <p className="text-[11px]" style={{ color: "#606060" }}>{m.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge className={`text-[10px] px-2 py-0.5 ${roleStyle[m.role]}`}>{m.role}</Badge>
                  </td>
                  <td className="px-4 py-3 text-[11px]" style={{ color: "#707070" }}>{new Date(m.joined_at).toLocaleDateString()}</td>
                  <td className="px-4 py-3">
                    {m.role !== "owner" && (
                      <Button variant="outline" onClick={() => setRemoving(m.id)} className="h-7 text-[11px] gap-1" style={{ borderColor: "#4a2020", color: "#cc4b4b" }}>
                        <Trash2 className="w-3 h-3" /> Remove
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Dialog open={showInvite} onOpenChange={setShowInvite}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader><DialogTitle className="text-[15px]">Invite team member</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            {error && <p className="text-[12px]" style={{ color: "#cc4b4b" }}>{error}</p>}
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#a0a0a0" }}>Email address</Label>
              <Input type="email" value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} placeholder="colleague@company.com"
                className="h-8 text-[12px]" style={{ background: "#242424", borderColor: "#2d2d2d", color: "#e0e0e0" }} />
            </div>
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#a0a0a0" }}>Role</Label>
              <Select value={inviteRole} onValueChange={v => setInviteRole(v as Role)}>
                <SelectTrigger className="h-8 text-[12px]" style={{ background: "#242424", borderColor: "#2d2d2d", color: "#c0c0c0" }}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin" className="text-[12px]">Admin</SelectItem>
                  <SelectItem value="member" className="text-[12px]">Member</SelectItem>
                  <SelectItem value="viewer" className="text-[12px]">Viewer</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowInvite(false)} className="h-8 text-[12px]" style={{ borderColor: "#2d2d2d", color: "#c0c0c0" }}>Cancel</Button>
            <Button onClick={handleInvite} disabled={sending || !inviteEmail} className="h-8 text-[12px] text-white" style={{ background: "#3b82f6" }}>
              {sending ? "Sending…" : "Send invite"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!removing} onOpenChange={() => setRemoving(null)}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader><DialogTitle className="text-[15px]">Remove team member</DialogTitle></DialogHeader>
          <p className="text-[12px]" style={{ color: "#a0a0a0" }}>This member will lose access immediately and all their API keys will be revoked. This cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)} className="h-8 text-[12px]" style={{ borderColor: "#2d2d2d", color: "#c0c0c0" }}>Cancel</Button>
            <Button onClick={() => removing && handleRemove(removing)} className="h-8 text-[12px] text-white" style={{ background: "#cc4b4b" }}>Remove member</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
