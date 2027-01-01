// Tedious imports Azure credentials eagerly. Datsumi only offers SQL password authentication.
function unsupportedAzureAuth(): never {
  throw new Error("Azure authentication is not supported by this SQL Server driver.");
}

export {
  unsupportedAzureAuth as isTokenCredential,
  unsupportedAzureAuth as ClientSecretCredential,
  unsupportedAzureAuth as DefaultAzureCredential,
  unsupportedAzureAuth as ManagedIdentityCredential,
  unsupportedAzureAuth as UsernamePasswordCredential,
};
