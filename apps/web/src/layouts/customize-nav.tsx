/**
 * "Phone tabs and pinned pages": each person picks the four pages on their phone's tab bar (NAV2;
 * a chief might swap Open shifts for Coverage, NAV1) and pins pages to the top of the sidebar
 * (SHL6). Kept on this device.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { navPages, PHONE_TAB_COUNT, phoneTabs, type NavGroup } from "@/routes/nav";
import { updateNavPrefs, useNavPrefs } from "./nav-prefs";

export function CustomizeNav({ open, onOpenChange, groups }: { open: boolean; onOpenChange: (o: boolean) => void; groups: NavGroup[] }) {
  const prefs = useNavPrefs();
  // Menu entries and the pages under them (EVE1): any page can be a tab or a pin.
  const all = navPages(groups);
  const [tabs, setTabs] = useState<string[]>([]);
  const [pinned, setPinned] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setTabs(phoneTabs(all, prefs.tabs).map((i) => i.id));
    setPinned(prefs.pinned);
    // Only when opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const save = () => {
    // Keep the menu's order, so the tab bar reads the same way as the sidebar.
    const order = all.map((i) => i.id);
    updateNavPrefs(() => ({ tabs: order.filter((id) => tabs.includes(id)), pinned: order.filter((id) => pinned.includes(id)) }));
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby="custom-title" className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle id="custom-title">Phone tabs and pinned pages</DialogTitle>
        <DialogDescription>Choose {PHONE_TAB_COUNT} pages for the tab bar on your phone; everything else stays under More. Pinned pages sit at the top of the menu.</DialogDescription>
      </DialogHeader>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-muted-foreground text-left text-xs">
              <th scope="col" className="py-1 font-medium">Page</th>
              <th scope="col" className="w-24 py-1 text-center font-medium">
                Phone tab <span className="tabular-nums">({tabs.length}/{PHONE_TAB_COUNT})</span>
              </th>
              <th scope="col" className="w-20 py-1 text-center font-medium">Pinned</th>
            </tr>
          </thead>
          <tbody>
            {all.map((i) => (
              <tr key={i.id} className="border-t">
                <th scope="row" className="py-1.5 text-left font-normal">
                  <span className="flex items-center gap-stack">
                    <i.icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
                    {i.label}
                  </span>
                </th>
                <td className="text-center">
                  <Checkbox
                    aria-label={`${i.label} on the phone tab bar`}
                    checked={tabs.includes(i.id)}
                    disabled={!tabs.includes(i.id) && tabs.length >= PHONE_TAB_COUNT}
                    onChange={() => setTabs((t) => toggle(t, i.id))}
                  />
                </td>
                <td className="text-center">
                  <Checkbox aria-label={`Pin ${i.label}`} checked={pinned.includes(i.id)} onChange={() => setPinned((p) => toggle(p, i.id))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DialogFooter>
        <Button
          variant="ghost"
          onClick={() => {
            updateNavPrefs(() => ({ tabs: null, pinned: [] }));
            onOpenChange(false);
          }}
        >
          Reset
        </Button>
        <Button onClick={save} disabled={tabs.length === 0}>
          Save
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
