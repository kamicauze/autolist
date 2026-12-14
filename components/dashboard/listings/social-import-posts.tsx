"use client";

import { useActionState } from "react";
import { sellerPrimaryButtonClass, sellerSurfaceClass } from "@/components/dashboard/seller-dashboard-ui";
import { beginSocialImport } from "@/lib/actions/website-import";
import type { SocialImportProvider, SocialPost } from "@/lib/import/meta-inventory";
import { cn } from "@/lib/utils";

export function SocialImportPosts({ posts, provider, page }: {
  posts: SocialPost[]; provider: SocialImportProvider; page?: string;
}) {
  const [state, action, pending] = useActionState(beginSocialImport.bind(null, provider), { error: null });
  if (!posts.length) return <p className={cn(sellerSurfaceClass, "p-5 text-sm text-muted-foreground")}>There are no recent posts to import.</p>;

  return (
    <form action={action} className={cn(sellerSurfaceClass, "space-y-4 p-5")}>
      {page ? <input type="hidden" name="page" value={page} /> : null}
      <ul className="divide-y divide-[#ededed]">
        {posts.map((post) => (
          <li key={post.id} className="flex flex-wrap items-center gap-3 py-3 sm:flex-nowrap">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
              <input type="checkbox" name="posts" value={post.id} className="size-4 shrink-0 accent-primary" />
              {post.photos[0] ? (
                // eslint-disable-next-line @next/next/no-img-element -- Preview source photos without proxying them.
                <img src={post.photos[0]} alt="" width={64} height={48} className="h-12 w-16 shrink-0 rounded object-cover"
                  loading="lazy" referrerPolicy="no-referrer" />
              ) : null}
              <span className="line-clamp-3 break-words">{post.text.trim().slice(0, 260) || "Post without a caption"}</span>
            </label>
            {post.permalink ? <a href={post.permalink} target="_blank" rel="noreferrer" className="text-sm font-medium text-primary underline">Open post</a> : null}
          </li>
        ))}
      </ul>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      <button type="submit" disabled={pending} className={sellerPrimaryButtonClass}>
        {pending ? "Preparing review…" : "Review selected posts"}
      </button>
    </form>
  );
}
