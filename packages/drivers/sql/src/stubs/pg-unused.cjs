// Datsumi runs on Node and passes explicit connection fields rather than Cloudflare sockets or URLs.
exports.CloudflareSocket = function unsupportedCloudflareSocket() {
  throw new Error("Cloudflare Workers sockets are not supported.");
};
exports.parse = function unsupportedConnectionString() {
  throw new Error("PostgreSQL connection strings are not supported; pass explicit fields.");
};
