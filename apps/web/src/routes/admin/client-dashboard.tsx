/** Preview a Client's dashboard (docs/adr/0036): what their Client logins see. Opened from the Clients page. */
import { Link, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { ClientDashboardView } from "@/features/client-portal/dashboard";

export function ClientDashboardPage() {
  const { id } = useParams();
  return (
    <div className="space-y-3">
      <Link to="/clients" className="text-link inline-flex items-center gap-1 text-sm font-medium print:hidden">
        <ArrowLeft className="size-4" aria-hidden /> Clients
      </Link>
      <ClientDashboardView clientId={id} preview />
    </div>
  );
}
