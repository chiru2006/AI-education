import type { NextConfig } from "next";

// Which website this build is: "student" or "teacher" (set per deployment).
// Leave empty locally to see both sides.
const ROLE = process.env.NEXT_PUBLIC_APP_ROLE;
const OTHER = ROLE === "student" ? "teacher" : ROLE === "teacher" ? "student" : null;

const nextConfig: NextConfig = {
  async redirects() {
    if (!ROLE || !OTHER) return [];
    return [
      // The site's home page goes straight to this side's login
      { source: "/", destination: `/${ROLE}/login`, permanent: false },
      // The other side's pages do not exist on this website
      { source: `/${OTHER}`, destination: `/${ROLE}/login`, permanent: false },
      { source: `/${OTHER}/:path*`, destination: `/${ROLE}/login`, permanent: false },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
