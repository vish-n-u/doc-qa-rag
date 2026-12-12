import type { MetadataRoute } from "next";

// Search engines may index the public pages, never the signed-in app.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/app", "/ask", "/documents", "/api/"] },
  };
}
