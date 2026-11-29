/** @type {import('next').NextConfig} */
const nextConfig = {
  // Twilio's SDK uses Node APIs; keep it server-side and unbundled.
  serverExternalPackages: ["twilio"],
};

export default nextConfig;
