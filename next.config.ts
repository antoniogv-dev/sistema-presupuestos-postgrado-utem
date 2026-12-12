import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";

initOpenNextCloudflareForDev();

const nextConfig: NextConfig = {
  typedRoutes: false,
  async headers() {
    return [
      { source: "/:path*", headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
      ] },
      { source: "/api/:path*", headers: [{key:"Cache-Control", value:"private, no-store, max-age=0"}] },
    ];
  },
  // Requerido por OpenNext para que Prisma y el cliente generado se incluyan
  // correctamente en el bundle destinado al runtime workerd de Cloudflare.
  serverExternalPackages: ["@prisma/client", ".prisma/client"],
};

export default nextConfig;
