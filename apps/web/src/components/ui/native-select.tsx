import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** shadcn "native-select": a styled <select>; native pickers work best on phones and installed apps. 44px on touch (ACC3). */
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <div className={cn("relative w-fit", className)}>
      <select
        data-slot="native-select"
        className="border-input focus-visible:border-ring rounded-control h-control pointer-coarse:h-touch pointer-coarse:text-lg w-full cursor-pointer appearance-none truncate border bg-transparent py-1 pr-8 pl-2.5 text-sm dark:[&>option]:bg-popover disabled:cursor-not-allowed disabled:opacity-50"
        {...props}
      />
      <ChevronDown className="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2" />
    </div>
  );
}

export { NativeSelect };

function NativeSelectOption(props: React.ComponentProps<"option">) {
  return <option data-slot="native-select-option" {...props} />;
}

function NativeSelectOptGroup(props: React.ComponentProps<"optgroup">) {
  return <optgroup data-slot="native-select-optgroup" {...props} />;
}

export { NativeSelectOption, NativeSelectOptGroup };
