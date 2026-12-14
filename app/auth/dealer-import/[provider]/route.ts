import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { dealerImportSession } from "@/lib/data/dealer-import-session";
import { metaAuthorizationUrl, socialImportProvider } from "@/lib/import/meta-inventory";
import { getMetaImportConfig, writeMetaImportCookie } from "@/lib/import/meta-import-session";

export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const provider = socialImportProvider.safeParse((await params).provider);
  if (!provider.success) return new NextResponse(null, { status: 404 });
  const config = getMetaImportConfig(provider.data);
  if (!config || request.nextUrl.origin !== config.origin) return new NextResponse(null, { status: 404 });
  const account = await dealerImportSession();
  if (!account) return NextResponse.redirect(new URL("/dashboard/listings/import", config.origin));

  const state = randomBytes(32).toString("base64url");
  await writeMetaImportCookie(config, {
    purpose: "state", provider: provider.data, userId: account.userId, dealerId: account.dealerId,
  }, state);
  return NextResponse.redirect(metaAuthorizationUrl(config, state), { headers: { "Cache-Control": "no-store" } });
}
