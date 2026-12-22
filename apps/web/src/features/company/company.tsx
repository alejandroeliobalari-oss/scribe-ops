/**
 * Companies in the web app (docs/adr/0067): which company this address belongs to, and its mark.
 * A company without a logo keeps the Roster wordmark.
 */
import { useQuery } from "@tanstack/react-query";
import type { AddressInfo, CompanyBrand } from "@scribe-ops/shared";
import { BrandMark } from "@/components/brand";
import { get } from "@/lib/api";
import { cn } from "@/lib/utils";

/** GET /auth/company: single address, the shared root, a company's own address, or none. */
export function useAddressInfo() {
  return useQuery({ queryKey: ["address-info"], queryFn: () => get<AddressInfo>("/auth/company"), staleTime: Infinity, retry: 1 });
}

/**
 * The company's logo when it has one, else the Roster wordmark. Sized by the text size class, like
 * BrandMark. In dark mode the logo sits on white, since most are drawn for a light page.
 */
export function CompanyMark({ company, className }: { company: Pick<CompanyBrand, "name" | "logoUrl"> | null | undefined; className?: string }) {
  if (!company?.logoUrl) return <BrandMark className={className} />;
  return (
    <span className={cn("inline-flex min-w-0 leading-none", className)}>
      <img src={company.logoUrl} alt={company.name} className="h-[1.1em] min-h-7 max-w-[min(10em,100%)] object-contain dark:rounded-sm dark:bg-white dark:p-0.5" />
    </span>
  );
}

/** The mark on pages opened without signing in: the company of this address (GET /auth/company). */
export function AddressMark({ className }: { className?: string }) {
  return <CompanyMark company={useAddressInfo().data?.company} className={className} />;
}
