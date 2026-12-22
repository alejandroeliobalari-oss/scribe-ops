/**
 * A company's text and WhatsApp numbers, which only Roster staff assign (docs/adr/0073). Rows with
 * the number and its state, edited in a dialog (after Contra's texting page and incident.io's
 * contact dialog, Mobbin). Kit only, no new component.
 */
import { useState } from "react";
import { CompanyNumbersInput, type CompanyNumber, type OwnerCompanyDetail } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { problem, useSetNumbers } from "./api";

const KIND: Record<CompanyNumber["kind"], string> = { own: "Its own number", shared: "Roster's shared number", none: "No number yet" };

export function NumbersCard({ c }: { c: OwnerCompanyDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader
        title="Messaging numbers"
        description="The numbers it texts from and gets WhatsApp messages on."
        action={
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            Change numbers
          </Button>
        }
      />
      <CardContent>
        <ul className="divide-y">
          {([["Text messages", c.numbers.sms], ["WhatsApp", c.numbers.whatsapp]] as const).map(([label, n]) => (
            <li key={label} className="flex items-start justify-between gap-group py-3 text-sm first:pt-0 last:pb-0">
              <div className="min-w-0">
                <h3 className="font-medium">{label}</h3>
                {n.number && <span className="block tabular-nums">{n.number}</span>}
                <span className="text-muted-foreground">{KIND[n.kind]}</span>
              </div>
              {n.kind !== "none" && <Badge variant={n.on ? "success" : "secondary"}>{n.on ? "On" : "Off"}</Badge>}
            </li>
          ))}
        </ul>
      </CardContent>
      {open && <NumbersDialog c={c} onClose={() => setOpen(false)} />}
    </Card>
  );
}

type Key = keyof CompanyNumbersInput;

function NumbersDialog({ c, onClose }: { c: OwnerCompanyDetail; onClose: () => void }) {
  const own = c.numbers.own;
  const start: Record<Key, string> = { smsNumber: own.smsNumber ?? "", whatsappNumber: own.whatsappNumber ?? "", whatsappPhoneNumberId: own.whatsappPhoneNumberId ?? "" };
  const [v, setV] = useState(start);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const save = useSetNumbers();
  const toast = useToast();
  const input = (k: Key, inputMode: "tel" | "numeric") => <Input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} inputMode={inputMode} autoComplete="off" />;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = CompanyNumbersInput.safeParse(Object.fromEntries(Object.entries(v).map(([k, s]) => [k, s.trim() || null])));
    if (!parsed.success) {
      const f: typeof errors = {};
      for (const i of parsed.error.issues) f[i.path[0] as Key] ??= i.message;
      return setErrors(f);
    }
    setErrors({});
    save.mutate(
      { id: c.id, numbers: parsed.data },
      {
        onSuccess: () => (onClose(), toast(`Numbers saved for ${c.name}.`)),
        onError: (err) => {
          const field = err instanceof ApiError ? (err.body as { field?: Key } | null)?.field : undefined;
          if (field) setErrors({ [field]: problem(err) });
          else toast(problem(err), "error");
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} dirty={(Object.keys(start) as Key[]).some((k) => v[k] !== start[k])} aria-labelledby="numbers-h" className="sm:max-w-md">
      <form className="contents" onSubmit={submit} noValidate>
        <DialogHeader>
          <DialogTitle id="numbers-h">Numbers for {c.name}</DialogTitle>
          <DialogDescription>Use numbers that are already on Roster's own accounts. Leave a number empty to use the shared one. Its managers see the change in their Activity Log.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Field label="Text number" error={errors.smsNumber} hint="With the country code, like +15551234567.">
            {input("smsNumber", "tel")}
          </Field>
          <Field label="WhatsApp number" error={errors.whatsappNumber} hint="With the country code, like +15551234567.">
            {input("whatsappNumber", "tel")}
          </Field>
          <Field label="WhatsApp phone number ID" error={errors.whatsappPhoneNumberId} hint="Digits only, from the number's page in Meta's WhatsApp Manager. Messages find the company by it.">
            {input("whatsappPhoneNumberId", "numeric")}
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save numbers
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
