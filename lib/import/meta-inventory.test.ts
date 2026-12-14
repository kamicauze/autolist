import assert from "node:assert/strict";
import { test } from "node:test";
import { exchangeMetaCode, listSocialImportAccounts, listSocialImportPosts, metaAuthorizationUrl, socialPostToReview, type MetaImportConfig } from "./meta-inventory";

const facebook: MetaImportConfig = {
  provider: "facebook", origin: "https://staging.example.test", appId: "123", configId: "456", secret: "sample-app-secret",
};
const instagram: MetaImportConfig = { ...facebook, provider: "instagram", configId: "789" };

test("Facebook OAuth uses the business configuration and dealer import callback", async () => {
  const login = metaAuthorizationUrl(facebook, "sample-state");
  const callback = "https://staging.example.test/auth/dealer-import/facebook/callback";
  assert.equal(login.hostname, "www.facebook.com");
  assert.equal(login.searchParams.get("config_id"), "456");
  assert.equal(login.searchParams.has("scope"), false);
  assert.equal(login.searchParams.get("redirect_uri"), callback);
  assert.equal(login.searchParams.get("state"), "sample-state");
  const token = await exchangeMetaCode(facebook, "sample-code", async (input, request) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "graph.facebook.com");
    if (url.pathname.endsWith("/debug_token")) {
      assert.equal(request?.method, "GET");
      assert.equal(new Headers(request?.headers).get("Authorization"), "Bearer 123|sample-app-secret");
      assert.equal(url.searchParams.get("input_token"), "sample-user-token");
      return Response.json({ data: {
        is_valid: true, app_id: "123", type: "USER", scopes: ["pages_show_list", "pages_read_engagement", "public_profile"],
      } });
    }
    assert.match(url.pathname, /\/oauth\/access_token$/);
    assert.equal(url.searchParams.get("redirect_uri"), callback);
    assert.equal(url.searchParams.get("code"), "sample-code");
    assert.equal(request?.redirect, "error");
    return Response.json({ access_token: "sample-user-token", expires_in: 3600 });
  });
  assert.equal(token.access_token, "sample-user-token");
});

test("list and read only granted Facebook Pages, with the Page token kept on the server", async () => {
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    requests.push(url.pathname.split("/").slice(2).join("/"));
    assert.equal(url.hostname, "graph.facebook.com");
    assert.equal(url.searchParams.has("access_token"), false);
    assert.match(url.searchParams.get("appsecret_proof") ?? "", /^[0-9a-f]{64}$/);
    if (url.pathname.endsWith("/me/accounts")) {
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer sample-user-token");
      return Response.json({ data: [{ id: "555", name: "Sample Motors", access_token: "sample-page-token" }] });
    }
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer sample-page-token");
    return Response.json({ data: [{
      id: "555_789", message: "Make: Mazda\nModel: CX-5\nYear: 2019\nPrice: KSh 2,350,000\nMileage: 59,000 km\nFeatures: Heated Seats, Power Windows, Electric Windows, A/C",
      permalink_url: "https://www.facebook.com/sample/posts/789",
      full_picture: "https://scontent.xx.fbcdn.net/sample.jpg",
      attachments: { data: [{ subattachments: { data: [
        { media: { image: { src: "https://scontent.xx.fbcdn.net/sample.jpg" } } },
        { media: { image: { src: "https://scontent.xx.fbcdn.net/side.jpg" } } },
      ] } }] },
    }] });
  };

  assert.deepEqual(await listSocialImportAccounts(facebook, "sample-user-token", fetcher), [{ id: "555", name: "Sample Motors" }]);
  await assert.rejects(listSocialImportPosts(facebook, "sample-user-token", "999", fetcher), /connected Facebook Pages/);
  assert.deepEqual(requests, ["me/accounts", "me/accounts"]);
  const [post] = await listSocialImportPosts(facebook, "sample-user-token", "555", fetcher);
  assert.equal(requests.at(-1), "555/posts");
  assert.equal(post.photos.length, 2);
  const row = socialPostToReview(post);
  assert.deepEqual([row.stockId, row.make, row.model, row.year, row.price, row.mileage, row.outcome],
    ["555_789", "Mazda", "CX-5", "2019", "2350000", "59000", "ready"]);
  assert.equal(row.features.length, 2);
  assert.deepEqual(row.unconfirmedFeatures, ["A/C"]);
});

test("Instagram reads only professional accounts connected to granted Pages and preserves carousel images", async () => {
  const login = metaAuthorizationUrl(instagram, "sample-state");
  assert.equal(login.hostname, "www.facebook.com");
  assert.equal(login.searchParams.get("config_id"), "789");
  assert.match(login.searchParams.get("redirect_uri") ?? "", /\/instagram\/callback$/);
  const token = await exchangeMetaCode(instagram, "sample-code", async (input) => {
    if (new URL(String(input)).pathname.endsWith("/oauth/access_token")) {
      return Response.json({ access_token: "sample-instagram-token" });
    }
    return Response.json({ data: {
      is_valid: true, app_id: "123", type: "USER", scopes: ["instagram_basic", "pages_read_engagement", "pages_show_list"],
    } });
  });
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "graph.facebook.com");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer sample-instagram-token");
    if (url.pathname.endsWith("/me/accounts")) {
      assert.match(url.searchParams.get("fields") ?? "", /instagram_business_account/);
      return Response.json({ data: [
        { id: "555", name: "Sample Motors", access_token: "sample-page-token", instagram_business_account: { id: "321", username: "sample_motors" } },
        { id: "556", name: "Page without Instagram", access_token: "unlinked-page-token" },
      ] });
    }
    assert.match(url.pathname, /\/321\/media$/);
    return Response.json({ data: [{
      id: "123", caption: "Price: USD 20,000\nYear: 2019\nYear: 2020\nMileage: 50,000 mi",
      media_type: "CAROUSEL_ALBUM", permalink: "https://www.instagram.com/p/sample/",
      children: { data: [
        { media_type: "IMAGE", media_url: "https://scontent.cdninstagram.com/sample.jpg" },
        { media_type: "IMAGE", media_url: "https://cdninstagram.com.example.test/image.jpg" },
        { media_type: "VIDEO", media_url: "https://scontent.cdninstagram.com/sample.mp4" },
      ] },
    }] });
  };
  assert.deepEqual(await listSocialImportAccounts(instagram, token.access_token, fetcher), [{ id: "555", name: "@sample_motors" }]);
  await assert.rejects(listSocialImportPosts(instagram, token.access_token, "321", fetcher), /connected Facebook Pages/);
  await assert.rejects(listSocialImportPosts(instagram, token.access_token, "556", fetcher), /linked to your Instagram/);
  const [post] = await listSocialImportPosts(instagram, token.access_token, "555", fetcher);
  assert.deepEqual(post.photos, ["https://scontent.cdninstagram.com/sample.jpg"]);
  const row = socialPostToReview(post);
  assert.deepEqual([row.price, row.year, row.mileage, row.outcome], ["", "", "", "needs_details"]);
});

test("Facebook connections require both read scopes and reject granted management access", async () => {
  for (const granted of [["pages_show_list"], ["pages_show_list", "pages_read_engagement", "pages_manage_posts"]]) {
    await assert.rejects(exchangeMetaCode(facebook, "sample-code", async (input) => {
      if (new URL(String(input)).pathname.endsWith("/oauth/access_token")) {
        return Response.json({ access_token: "sample-user-token" });
      }
      return Response.json({ data: { is_valid: true, app_id: "123", type: "USER", scopes: granted } });
    }), /expected read-only import permissions/);
  }
});

test("Instagram connections reject publishing access", async () => {
  await assert.rejects(exchangeMetaCode(instagram, "sample-code", async (input) => {
    if (new URL(String(input)).pathname.endsWith("/oauth/access_token")) {
      return Response.json({ access_token: "sample-instagram-token" });
    }
    return Response.json({ data: {
      is_valid: true, app_id: "123", type: "USER",
      scopes: ["instagram_basic", "pages_read_engagement", "pages_show_list", "instagram_content_publish"],
    } });
  }), /expected read-only import permissions/);
});
