import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // One Room instance owns media state for the whole session; StrictMode's
  // double effect mount would open two signaling connections per join.
  reactStrictMode: false,
};

export default nextConfig;
