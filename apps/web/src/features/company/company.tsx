/**
 * Companies in the web app (docs/adr/0067): which company this address belongs to, and its mark.
 * ScribeAmerica and any company without a logo keep the Roster wordmark.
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

/** The company's logo when it has one, else the Roster wordmark. Sized by the text size class, like BrandMark. */
export function CompanyMark({ company, className }: { company: Pick<CompanyBrand, "name" | "logoUrl"> | null | undefined; className?: string }) {
  if (!company?.logoUrl) return <BrandMark className={className} />;
  return (
    <span className={cn("inline-flex leading-none", className)}>
      <img src={company.logoUrl} alt={company.name} className="h-[0.8em] max-w-[10em] object-contain" />
    </span>
  );
}
