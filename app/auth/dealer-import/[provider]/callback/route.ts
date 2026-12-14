import { NextResponse, type NextRequest } from "next/server";
import { dealerImportSession } from "@/lib/data/dealer-import-session";
import { exchangeMetaCode, MetaImportPermissionError, socialImportProvider } from "@/lib/import/meta-inventory";
import { clearMetaImportCookie, getMetaImportConfig, readMetaImportCookie, writeMetaImportCookie } from "@/lib/import/meta-import-session";

export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const provider = socialImportProvider.safeParse((await params).provider);
  if (!provider.success) return new NextResponse(null, { status: 404 });
  const config = getMetaImportConfig(provider.data);
  if (!config || request.nextUrl.origin !== config.origin) return new NextResponse(null, { status: 404 });

  const target = new URL(`/dashboard/listings/import/social/${provider.data}`, config.origin);
  const redirect = () => NextResponse.redirect(target, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  const account = await dealerImportSession();
  if (!account) return redirect();
  const stateScope = { purpose: "state" as const, provider: provider.data, userId: account.userId, dealerId: account.dealerId };
  const state = await readMetaImportCookie(config, stateScope);
  const code = request.nextUrl.searchParams.get("code");
  if (state && state === request.nextUrl.searchParams.get("state")) {
    await clearMetaImportCookie(stateScope);
    if (code && code.length <= 4096) {
      try {
        const token = await exchangeMetaCode(config, code);
        await writeMetaImportCookie(config, { ...stateScope, purpose: "token" }, token.access_token, token.expires_in);
        return redirect();
      } catch (error) {
        console.warn("Meta import callback failed", { provider: provider.data, errorType: error instanceof Error ? error.name : "Unknown" });
        if (error instanceof MetaImportPermissionError) {
          target.searchParams.set("connection", "permissions");
          return redirect();
        }
      }
    }
  }

  target.searchParams.set("connection", state && state === request.nextUrl.searchParams.get("state") ? "failed" : "expired");
  return redirect();
}
