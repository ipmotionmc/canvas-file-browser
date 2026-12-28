// The release public key, scripts/release/update-public.pem, built into the app so a Windows install can
// check the website's release file before it runs an installer. The payload never carries .pem files;
// a test keeps this copy the same as the file.
export const releasePublicKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAca4FaGeQSWoTT/h1790sxwsNfMleLg7jBPZANKJjA4E=
-----END PUBLIC KEY-----
`
