import type { NextConfig } from "next";

const isStaticExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  ...(isStaticExport
    ? { output: "export" }
    : {
        async rewrites() {
          const backend = (
            process.env.API_URL ||
            process.env.NEXT_PUBLIC_API_URL ||
            "http://127.0.0.1:4000"
          ).replace(/\/$/, "");
          return [{ source: "/socket.io/:path*", destination: backend + "/socket.io/:path*" }, { source: "/api/:path*", destination: backend + "/api/:path*" }];
        },
      }),
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
