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
import type { Role, TeamMember } from "@/types";

const roleStyle: Record<Role, string> = {
  owner:  "bg-[#160d2e] text-[#8b5cf6] border-0",
  admin:  "bg-[#1a1030] text-[#a78bfa] border-0",
  member: "bg-[#1b1c2e] text-[#c0c0e0] border-0",
  viewer: "bg-[#0e0f1a] text-[#606080] border-0",
};

export default function TeamPage() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("member");
  const [removing, setRemoving] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    supabase.schema("api" as never).from("my_team_members").select("*").order("joined_at")
    .then((membersRes) => {
      setMembers((membersRes.data ?? []) as TeamMember[]);
      setLoading(false);
    });
  }, []);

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
            className="h-8 text-[12px] text-white gap-1.5"
            style={{ background: "#8b5cf6" }}
          >
            <UserPlus className="w-3.5 h-3.5" /> Invite member
          </Button>
        }
      />

      {error && <p className="mb-4 text-[12px] px-3 py-2 rounded" style={{ color: "#cc4b4b", background: "rgba(204,75,75,0.08)" }}>{error}</p>}

      <div className="card-base overflow-x-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-5 h-5 border-2 border-[#8b5cf6] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                {["Member", "Role", "Joined", ""].map(h => (
                  <th key={h} className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wide" style={{ color: "#606080" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {members.map((m, i) => (
                <tr key={m.id} className="border-b" style={{ borderColor: "rgba(255,255,255,0.04)", background: i % 2 === 0 ? "transparent" : "rgba(14,15,26,0.4)" }}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <Avatar className="w-7 h-7">
                        <AvatarFallback className="text-[10px]" style={{ background: "rgba(139,92,246,0.1)", color: "#8b5cf6" }}>
                          {(m.display_name ?? m.email).slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="text-[12px] font-medium" style={{ color: "#d0d0f0" }}>{m.display_name ?? m.email.split("@")[0]}</p>
                        <p className="text-[11px]" style={{ color: "#606080" }}>{m.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge className={`text-[10px] px-2 py-0.5 ${roleStyle[m.role]}`}>{m.role}</Badge>
                  </td>
                  <td className="px-4 py-3 text-[11px]" style={{ color: "#7878a0" }}>{new Date(m.joined_at).toLocaleDateString()}</td>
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
                className="h-8 text-[12px]" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#d0d0f0" }} />
            </div>
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#a0a0a0" }}>Role</Label>
              <Select value={inviteRole} onValueChange={v => setInviteRole(v as Role)}>
                <SelectTrigger className="h-8 text-[12px]" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#c0c0e0" }}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin" className="text-[12px]">Admin</SelectItem>
                  <SelectItem value="member" className="text-[12px]">Member</SelectItem>
                  <SelectItem value="viewer" className="text-[12px]">Viewer</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowInvite(false)} className="h-8 text-[12px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "#c0c0e0" }}>Cancel</Button>
            <Button onClick={handleInvite} disabled={sending || !inviteEmail} className="h-8 text-[12px] text-white" style={{ background: "#8b5cf6" }}>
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
            <Button variant="outline" onClick={() => setRemoving(null)} className="h-8 text-[12px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "#c0c0e0" }}>Cancel</Button>
            <Button onClick={() => removing && handleRemove(removing)} className="h-8 text-[12px] text-white" style={{ background: "#cc4b4b" }}>Remove member</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
