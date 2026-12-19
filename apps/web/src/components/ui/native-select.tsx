import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { selectTrigger } from "./pro";

/** shadcn "native-select": a styled <select>; native pickers work best on phones and installed apps. 44px on touch (ACC3). */
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <div className={cn("relative w-fit", className)}>
      <select
        data-slot="native-select"
        // React Bits Pro App UI select trigger (docs/adr/0054) on a native <select>.
        className={cn(selectTrigger, "rounded-control h-control min-w-0 pointer-coarse:h-touch pointer-coarse:text-lg w-full appearance-none truncate py-1 pr-8 pl-2.5 dark:[&>option]:bg-popover")}
        {...props}
      />
      <ChevronDown className="text-neutral-900/66 dark:text-neutral-100/66 pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2" />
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
