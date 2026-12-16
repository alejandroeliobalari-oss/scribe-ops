import { useState } from "react";
import { useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { API_URL, ApiError, post } from "@/lib/api";

const ERRORS: Record<string, string> = {
  wrong_domain: "Sign in with your @scribeamerica.com Google account.",
  not_invited: "Your account isn't set up yet. Ask your manager to add you.",
  unverified: "Your Google account email isn't verified.",
  state: "Sign-in expired. Please try again.",
};

export function LoginPage() {
  const [params] = useSearchParams();
  const error = params.get("error");
  const qc = useQueryClient();
  const [email, setEmail] = useState("admin@scribeamerica.com");
  const [devError, setDevError] = useState<string | null>(null);

  const devLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await post("/auth/dev-login", { email });
      await qc.invalidateQueries({ queryKey: ["me"] });
    } catch (err) {
      setDevError(err instanceof ApiError ? String((err.body as { error?: string })?.error ?? err.status) : "failed");
    }
  };

  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <BrandMark className="block py-2 text-center text-4xl" />
          <CardTitle className="pt-4">Sign in</CardTitle>
          <CardDescription>Use your ScribeAmerica Google account.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && <p className="text-destructive text-sm">{ERRORS[error] ?? "Sign-in failed."}</p>}
          <Button asChild className="w-full">
            <a href={`${API_URL}/auth/google/login`}>Continue with Google</a>
          </Button>
          {import.meta.env.DEV && (
            <form onSubmit={devLogin} className="space-y-2 border-t pt-4">
              <Label htmlFor="dev-email">Dev login (local only)</Label>
              <Input id="dev-email" value={email} onChange={(e) => setEmail(e.target.value)} />
              {devError && <p className="text-destructive text-xs">{devError}</p>}
              <Button type="submit" variant="outline" size="sm" className="w-full">
                Sign in as this email
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
