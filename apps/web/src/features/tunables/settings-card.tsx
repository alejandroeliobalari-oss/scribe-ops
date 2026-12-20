/**
 * One Settings card of values that used to be fixed in code (docs/adr/0052). The fields come from
 * TUNABLE_FIELDS in @scribe-ops/shared, so a new value needs no new card: give it a page and card.
 */
import { useEffect, useState } from "react";
import { DEFAULT_TUNABLES, TUNABLE_CARDS, TUNABLE_FIELDS, tunableProblems, type TunableField, type Tunables } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, NumberField } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { DefaultNote, HourSelect, hourLabel } from "@/features/settings/kit";
import { useCan } from "@/lib/auth";
import { tunablesError, useSaveTunables, useTunablesQuery } from "./api";
import { orgZoneShort } from "@/lib/org-zone";

type Values = Record<string, number | string>;

function show(f: TunableField, v: number | string): string {
  if (f.kind === "hour") return hourLabel(Number(v));
  if (f.kind === "choice") return f.choices?.find((c) => c.value === v)?.label ?? String(v);
  return f.unit ? `${v} ${f.unit}` : String(v);
}

/** Every card of one Settings page, in TUNABLE_CARDS order. */
export function TunableCards({ page }: { page: string }) {
  return (
    <>
      {TUNABLE_CARDS.filter((c) => c.page === page).map((c) => (
        <TunableCard key={c.id} card={c.id} />
      ))}
    </>
  );
}

export function TunableCard({ card }: { card: string }) {
  const meta = TUNABLE_CARDS.find((c) => c.id === card)!;
  const fields = (TUNABLE_FIELDS as readonly TunableField[]).filter((f) => f.card === card);
  const q = useTunablesQuery();
  const saved = q.data;
  const save = useSaveTunables();
  const toast = useToast();
  const canEdit = useCan("settings");
  const [v, setV] = useState<Values>({});
  // Start from the saved values once they arrive, and again after a save or a change from elsewhere.
  useEffect(() => {
    if (saved) setV(Object.fromEntries(fields.map((f) => [f.key, (saved as Values)[f.key]!])));
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!saved || !Object.keys(v).length) return null;
  const merged = { ...(saved as Values), ...v } as Tunables;
  const problems = tunableProblems(merged).filter((p) => p.card === card).map((p) => p.message);
  const changed = fields.some((f) => v[f.key] !== (saved as Values)[f.key]);
  const id = (k: string) => `tun-${k.replace(/\W+/g, "-")}`;
  return (
    <Card id={`settings-${card}`}>
      <CardHeader>
        <CardTitle>{meta.title}</CardTitle>
        <CardDescription>{meta.description}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (problems.length) return;
            save.mutate(Object.fromEntries(fields.map((f) => [f.key, v[f.key]!])), { onSuccess: () => toast(`${meta.title} saved.`) });
          }}
        >
          <fieldset className="grid gap-x-group gap-y-stack sm:grid-cols-2" disabled={!canEdit}>
            {fields.map((f) => {
              const def = (DEFAULT_TUNABLES as Values)[f.key]!;
              const set = (x: number | string) => setV((o) => ({ ...o, [f.key]: x }));
              const note = (
                <>
                  {f.hint && <span className="block">{f.hint}</span>}
                  <DefaultNote value={v[f.key]} def={def} format={(x) => show(f, x as number | string)} onReset={() => set(def)} />
                </>
              );
              return (
                <Field key={f.key} id={id(f.key)} label={f.kind === "hour" ? `${f.label} (${orgZoneShort()})` : f.label} hint={note}>
                  {f.kind === "hour" ? (
                    <HourSelect id={id(f.key)} value={Number(v[f.key])} onValueChange={set} />
                  ) : f.kind === "choice" ? (
                    <NativeSelect id={id(f.key)} value={String(v[f.key])} onChange={(e) => set(e.target.value)}>
                      {f.choices!.map((c) => (
                        <NativeSelectOption key={c.value} value={c.value}>
                          {c.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  ) : (
                    <NumberField
                      id={id(f.key)}
                      className="w-36"
                      unit={f.unit}
                      min={f.min}
                      max={f.max}
                      step={f.step ?? 1}
                      value={v[f.key] as number}
                      onValueChange={(x) => set(x === "" ? (f.min ?? 0) : x)}
                    />
                  )}
                </Field>
              );
            })}
          </fieldset>
          {problems.map((p) => (
            <p key={p} className="text-destructive text-sm">
              {p}
            </p>
          ))}
          {save.error && <p className="text-destructive text-sm">{tunablesError(save.error)}</p>}
          {canEdit && (
            <Button type="submit" variant="outline" loading={save.isPending} disabled={!changed || problems.length > 0}>
              Save
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
