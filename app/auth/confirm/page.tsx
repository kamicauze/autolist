import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { confirmSignupEmail } from "@/lib/actions/auth-verification";
import { sanitizeNextPath } from "@/lib/supabase/auth-routing";

export const metadata: Metadata = {
  title: "Confirm your email | Autolist",
  referrer: "origin",
};

export default async function ConfirmEmailPage({ searchParams }: {
  searchParams: Promise<{ token_hash?: string | string[]; redirect_to?: string | string[] }>;
}) {
  const { token_hash: tokenHash, redirect_to: redirectTo } = await searchParams;
  // The email template passes the original signup or resend redirect. Forward
  // only its internal next path, never the redirect URL itself.
  const nextPath = typeof redirectTo === "string" && URL.canParse(redirectTo)
    ? sanitizeNextPath(new URL(redirectTo).searchParams.get("next"), "")
    : "";

  return (
    <main className="grid min-h-dvh place-items-center bg-muted px-4 py-8">
      <div className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-6 text-card-foreground sm:p-8">
        <h1 className="text-2xl font-semibold">Confirm your email</h1>
        {typeof tokenHash === "string" && tokenHash ? (
          <form action={confirmSignupEmail} className="space-y-4">
            <input type="hidden" name="token_hash" value={tokenHash} />
            <input type="hidden" name="next" value={nextPath} />
            <p className="text-muted-foreground">Confirm your email address to continue setting up your Autolist account.</p>
            <Button type="submit" className="w-full">Confirm email</Button>
          </form>
        ) : (
          <p className="text-muted-foreground">
            <Link href="/login?verification=failed" className="font-semibold text-primary underline">Go to sign in</Link>
            {" to request a new confirmation link."}
          </p>
        )}
      </div>
    </main>
  );
}
