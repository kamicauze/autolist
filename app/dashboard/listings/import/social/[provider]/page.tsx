import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { SocialImportPosts } from "@/components/dashboard/listings/social-import-posts";
import {
  SellerPageHeader, sellerGhostButtonClass, sellerPrimaryButtonClass, sellerSurfaceClass,
} from "@/components/dashboard/seller-dashboard-ui";
import { dealerImportSession } from "@/lib/data/dealer-import-session";
import {
  listSocialImportAccounts, listSocialImportPosts, metaId, socialImportNames, socialImportProvider, type SocialPost,
} from "@/lib/import/meta-inventory";
import { getMetaImportConfig, readMetaImportCookie } from "@/lib/import/meta-import-session";
import { cn } from "@/lib/utils";

export const metadata = { title: "Choose posts to import" };

export default async function SocialImportPage({ params, searchParams }: {
  params: Promise<{ provider: string }>;
  searchParams: Promise<{ page?: string; connection?: string }>;
}) {
  const provider = socialImportProvider.safeParse((await params).provider);
  const config = provider.success ? getMetaImportConfig(provider.data) : null;
  if (!config) notFound();
  const account = await dealerImportSession();
  if (!account) redirect("/dashboard/listings/import");

  const { page, connection } = await searchParams;
  const errors = {
    failed: "The connection did not complete. Try connecting again.",
    expired: "This sign-in attempt expired. Start a new connection below.",
    permissions: "Meta returned different permissions from the read-only access Autolist requires. The import connection was stopped.",
  };
  const connectionError = connection && Object.hasOwn(errors, connection) ? errors[connection as keyof typeof errors] : null;
  const name = socialImportNames[config.provider];
  const facebook = config.provider === "facebook";
  const chooseAccount = !metaId.safeParse(page).success;
  const sourcePath = `/dashboard/listings/import/social/${config.provider}`;
  const token = await readMetaImportCookie(config, {
    purpose: "token", provider: config.provider, userId: account.userId, dealerId: account.dealerId,
  });
  const connectHref = `/auth/dealer-import/${config.provider}`;
  let accounts: Awaited<ReturnType<typeof listSocialImportAccounts>> = [];
  let posts: SocialPost[] = [];
  let loadFailed = false;
  if (token) {
    try {
      if (chooseAccount) accounts = await listSocialImportAccounts(config, token);
      else posts = await listSocialImportPosts(config, token, page);
    } catch {
      loadFailed = true;
    }
  }

  return (
    <div className="space-y-6">
      <Link href="/dashboard/listings/import" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475467] hover:text-primary">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Import your cars
      </Link>
      <SellerPageHeader title={`Import from ${name}`} description="Choose recent posts with one vehicle per post, then review the details and photos." />
      {connectionError ? <p role="alert" className="text-sm text-red-700">{connectionError}</p> : null}
      {!token || loadFailed ? (
        <section className={cn(sellerSurfaceClass, "space-y-3 p-5")}>
          <p className="text-sm text-muted-foreground">
            {loadFailed ? "We could not read your posts. Reconnect and check access to your account."
              : facebook ? "Connect a Facebook Page you manage."
                : "Connect the Facebook Page linked to your Instagram professional account."}
          </p>
          <p className="text-sm text-muted-foreground">Autolist uses temporary, read-only access to show your recent posts for selection.</p>
          <a href={connectHref} className={sellerPrimaryButtonClass}>{loadFailed ? "Reconnect" : "Continue with Facebook"}</a>
        </section>
      ) : chooseAccount ? (
        <section className={cn(sellerSurfaceClass, "space-y-3 p-5")}>
          <h2 className="text-base font-semibold">{facebook ? "Choose a Facebook Page" : "Choose an Instagram account"}</h2>
          {accounts.length ? (
            <ul className="divide-y divide-[#ededed]">
              {accounts.map(({ id, name }) => (
                <li key={id}>
                  <Link href={`?page=${id}`} prefetch={false} className="block py-3 text-sm font-medium text-primary hover:underline">{name}</Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{facebook ? "No Pages are accessible from this connection." : "No Instagram professional accounts are linked to the Pages you authorized."}</p>}
          <a href={connectHref} className={sellerGhostButtonClass}>Connect another account</a>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Link href={sourcePath} prefetch={false} className={sellerGhostButtonClass}>{facebook ? "Change Page" : "Change account"}</Link>
            <a href={connectHref} className={sellerGhostButtonClass}>Connect another account</a>
          </div>
          <SocialImportPosts posts={posts} provider={config.provider} page={page} />
        </>
      )}
    </div>
  );
}
