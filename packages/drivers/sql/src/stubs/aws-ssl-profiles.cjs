// Datsumi passes explicit TLS options and custom CA certs, never mysql2's deprecated "Amazon RDS" profile.
Object.defineProperty(exports, "ca", {
  enumerable: true,
  get() {
    throw new Error(
      "Named AWS SSL profiles are not supported; supply a CA certificate explicitly.",
    );
  },
});
