/** Cover when away (ADM6, workstream 8, flag "cover_when_away"): hand your approvals to another manager for a date range. */
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { seesAllDivisions } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useMe } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { errorMessage, formatDate, todayLocal } from "@/features/directory/shared";
import { useDelegationManagers, useDelegations, useRemoveDelegation, useSaveDelegation } from "./api";

function CoverForm({ onDone, allowOthers }: { onDone?: () => void; allowOthers: boolean }) {
  const me = useMe();
  const managers = useDelegationManagers();
  const save = useSaveDelegation();
  const toast = useToast();
  const [from, setFrom] = useState(me.userId);
  const [to, setTo] = useState("");
  const [startsOn, setStartsOn] = useState(todayLocal());
  const [endsOn, setEndsOn] = useState(todayLocal());
  const people = managers.data ?? [];
  return (
    <form
      className="grid gap-stack sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { fromUserId: from, toUserId: to, startsOn, endsOn },
          {
            onSuccess: () => {
              toast("Cover saved");
              setTo("");
              onDone?.();
            },
          },
        );
      }}
    >
      {allowOthers && (
        <div className="grid gap-inner sm:col-span-2">
          <Label htmlFor="cover-from">Who's away</Label>
          <NativeSelect id="cover-from" className="w-full" value={from} onChange={(e) => setFrom(e.target.value)}>
            {people.map((p) => (
              <NativeSelectOption key={p.userId} value={p.userId}>
                {p.userId === me.userId ? `Me (${p.name})` : `${p.name} · ${p.roleLabel}`}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      )}
      <div className="grid gap-inner sm:col-span-2">
        <Label htmlFor="cover-to">Covered by</Label>
        <NativeSelect id="cover-to" className="w-full" required value={to} onChange={(e) => setTo(e.target.value)}>
          <NativeSelectOption value="">Pick a manager</NativeSelectOption>
          {people
            .filter((p) => p.userId !== from)
            .map((p) => (
              <NativeSelectOption key={p.userId} value={p.userId}>
                {p.name} · {p.roleLabel}
              </NativeSelectOption>
            ))}
        </NativeSelect>
      </div>
      <div className="grid gap-inner">
        <Label htmlFor="cover-start">From</Label>
        <Input id="cover-start" type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
      </div>
      <div className="grid gap-inner">
        <Label htmlFor="cover-end">To</Label>
        <Input id="cover-end" type="date" required min={startsOn} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
      </div>
      {save.isError && <p className="text-destructive text-sm sm:col-span-2">{errorMessage(save.error)}</p>}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={save.isPending || !to}>
          Save cover
        </Button>
      </div>
    </form>
  );
}

function CoverList() {
  const q = useDelegations();
  const remove = useRemoveDelegation();
  if (!q.data?.length) return <p className="text-sm">No cover set.</p>;
  return (
    <ul className="divide-y">
      {q.data.map((d) => (
        <li key={d.id} className="flex items-center gap-stack py-row text-sm">
          <span className="flex-1">
            <strong>{d.to.name}</strong> covers for <strong>{d.from.name}</strong>, {formatDate(d.startsOn)} to {formatDate(d.endsOn)}
          </span>
          {d.active && <Badge variant="info">Today</Badge>}
          <Button variant="ghost" size="icon-sm" aria-label={`Remove cover for ${d.from.name}`} onClick={() => remove.mutate(d.id)}>
            <Trash2 />
          </Button>
        </li>
      ))}
    </ul>
  );
}

const EXPLAIN =
  "While you're away, the manager covering for you gets your notifications (call-outs, requests, alerts) and, for Chief Scribes, your Divisions, so they can approve things for you.";

export function CoverDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle>Cover while I'm away</DialogTitle>
        <DialogDescription>{EXPLAIN}</DialogDescription>
      </DialogHeader>
      {open && <CoverForm onDone={() => onOpenChange(false)} allowOthers={false} />}
      <div className="grid gap-inner">
        <div className="text-sm font-medium">Current and upcoming</div>
        {open && <CoverList />}
      </div>
      <DialogFooter />
    </Dialog>
  );
}

/** Settings > Team: every cover in place; senior managers can set it for anyone. */
export function CoverCard() {
  const me = useMe();
  if (!useFlag("cover_when_away")) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cover when away</CardTitle>
        <CardDescription>{EXPLAIN}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        <CoverForm allowOthers={seesAllDivisions(me.role)} />
        <CoverList />
      </CardContent>
    </Card>
  );
}
