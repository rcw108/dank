/**
 * Features that stay hidden until they are connected and tested.
 *
 * requests — everything that sends a request to the site: the Withdraw tab,
 * button and screen, and the profile / email forms in Account. They reach
 * the site's own Gravity Forms through dank-sync. Turn on with
 * FEATURE_REQUESTS=on in Vercel, e.g. for Preview deployments only while
 * testing.
 *
 * Read on the server only (proxy, Server Components, Server Actions) and
 * passed down as props, so the client never disagrees with the server.
 */
export const features = {
  requests: process.env.FEATURE_REQUESTS === "on",
} as const;
