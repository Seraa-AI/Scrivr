/**
 * A self-signed test certificate, base64 DER, as a signature's
 * `X509Certificate` holds it. Made for these tests with `keytool`: RSA,
 * `CN=Test Signer, O=Scrivr test fixture`, valid 2026-12-09 to 2126-11-15.
 * Its key is `TEST_SIGNER_PRIVATE_KEY`, below.
 */
export const TEST_SIGNER_CERTIFICATE =
  "MIIDGjCCAgKgAwIBAgIIAOU8p0AsnQowDQYJKoZIhvcNAQELBQAwNDEcMBoGA1UEChMTU2NyaXZy" +
  "IHRlc3QgZml4dHVyZTEUMBIGA1UEAxMLVGVzdCBTaWduZXIwIBcNMjYxMjA5MDI1NjI3WhgPMjEy" +
  "NjExMTUwMjU2MjdaMDQxHDAaBgNVBAoTE1Njcml2ciB0ZXN0IGZpeHR1cmUxFDASBgNVBAMTC1Rl" +
  "c3QgU2lnbmVyMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlXHeieJN2yemDJA7XUXf" +
  "yWNd0/bw4gHWcWF7kLoHT+hI9MTWBrnSxpGGt0BvFRrFGVR9hUxnQYdl6/ogSSyv/UzNPEFEOAhN" +
  "BV/Hn9F8D6mcE16R9WUqzeg4K92EV3xyzgslWHdkUWixSiUNaSpaYHwUlbzNC+z8jmUfOxsRzhfB" +
  "Dp2GuXnN8bNgfbJN86HFMFZnk6uC8hxFYa05cDZ6YJ+DDtQZVQ860xhgMzb7Fjk1Gl70x3mweUfj" +
  "wJb87u1jFDRIyXbJsh0eeYQ2GTS1J6Zyn0mqnXR/HKQWD6aLqI3VPOmvfLJ86aj/sJ4qyLk1Sp9a" +
  "swThs2tGBzffuQpY8wIDAQABoy4wLDAdBgNVHQ4EFgQUiVaMViLWJDWvQGFi14bMf5/lvLUwCwYD" +
  "VR0PBAQDAgbAMA0GCSqGSIb3DQEBCwUAA4IBAQAEF5zDBZbsaz2Bfnk2KmQBVLy/XxBV+OMIvHtg" +
  "Q93OCgTi6xvw7yKfdzp7cRATxGY5+sVbhhFiLiOYdzZo7CIvjoVjDwm04fF3G6QSPvnmpxeKmdYb" +
  "NvwcKv98aAd4GA16A4MwYTvjDf3m+Vv8IVS/bFZKD4z9HblhM+qKBuzBF2OC8sZdKQu2PPRc/Ne1" +
  "ylsCgQWa7qx+rVR5fdY4G5LXGy6H3XEx+8bm2wditkECPIjl9ybrorzO/gyuZ37e0nncBemBPmJf" +
  "zv3Uv3t/1sjSSkSH115CFZMkTUPeCM6/PYkyWaQdLxE9apCkvgQR1QYpji2+6LFB/WnVUmQzPqvw";

/**
 * The private key of `TEST_SIGNER_CERTIFICATE`, PKCS #8 base64, kept so the
 * tests can sign packages Scrivr then verifies. It signs nothing outside them.
 */
export const TEST_SIGNER_PRIVATE_KEY =
  "MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCVcd6J4k3bJ6YM" +
  "kDtdRd/JY13T9vDiAdZxYXuQugdP6Ej0xNYGudLGkYa3QG8VGsUZVH2FTGdBh2Xr" +
  "+iBJLK/9TM08QUQ4CE0FX8ef0XwPqZwTXpH1ZSrN6Dgr3YRXfHLOCyVYd2RRaLFK" +
  "JQ1pKlpgfBSVvM0L7PyOZR87GxHOF8EOnYa5ec3xs2B9sk3zocUwVmeTq4LyHEVh" +
  "rTlwNnpgn4MO1BlVDzrTGGAzNvsWOTUaXvTHebB5R+PAlvzu7WMUNEjJdsmyHR55" +
  "hDYZNLUnpnKfSaqddH8cpBYPpouojdU86a98snzpqP+wnirIuTVKn1qzBOGza0YH" +
  "N9+5CljzAgMBAAECggEARXXoppPt9gfmsP406XR5wIQT71peud16y7YwlaMxlN11" +
  "U3dNt1CVfD/VqsUjHF8V72EK+nL5p0aEg/r9GKXRot0Yo4H+cEDDc9UB1vGqRSlj" +
  "ZslU9AcyrwPZX+IVCgjI36XklMrhcMlFZh30rsXFvgTOGI7pizp6ZMDxlCpPy0cf" +
  "UutPhJLNxbEDehQWvosNDE3k1/ddmAss0IqOczQK00N379Z9iGNWE7lrZGIT/Iyy" +
  "laHYG0UsusCBgwnJMjaqYC7NEtNe9xOGASkD+LvBxDToeaLwFNS9bnRLmOFWF1be" +
  "RioDvVaz6rQ8zX/N4rcvZeaQhe6AeEYoGkNUPtdD2QKBgQC/v+zvPCratTc4MnUd" +
  "ZqOOXeHHz7RonnaiwDOSEJFPyO5Q/XqKoEWJn/WwaYy1tNOUVGfRfhndn/QuzKxL" +
  "rw2oHQqLQu5s0Wtt8rlavfOgNrvPrS1bvY6kHkDNQcjalC/YF0s0YyKXGJgGPMxO" +
  "ZdlUJ8I7W52Mobl4lF3tYXvw9QKBgQDHhROOSbIQ9S1gB5sTB6mLngwqzBLS1DDm" +
  "/AKq2LhepUEKPNz2VLQwu5k6Dh0AfG1xWqYQmEDwMEZVZIFTvHEmxpOyvNhfWEPJ" +
  "jGf/TaRH2HaNV6epC4rV+7E/5xRAf/DsK5NA8Jz49T67IREocruOOmd6Hopqmj+6" +
  "tCpC3plRRwKBgQCay+sP2yfRdhgFAx7uxExngzzhXLmM99hYXQeE9GEK4vAZa/iA" +
  "bxCUIRFsAFm62ycviNBjHATvmNC88zhoxQImZIN9l2P5bzrmANxH+C70eRs3ddu3" +
  "QxkjPtUbnu7yHk1diriIqztidVVNO8nHxIslWA+CcdyHiou7XzNQjrFK/QKBgQCc" +
  "MfgvSk5WrDpLlWi3qyX2IVLRJlYOKwPlsKC980/S+HhEdYVeas1t4U+BfY8C1GYx" +
  "eY/MKgWcg45sR3Rfg4TpoEf8g464hbb70CmSWswjWrjkyhx9YIXeI16N8m+OVxrb" +
  "KPnsuvGIjSYBBVATZE6kd+COX95oujzuAyGam/1W/QKBgHrUcls+EtxD9m9H57ox" +
  "N8Ynxw/++m4VQfc5zGpT/18v2uMXz/aZ7cmxc/l8wk/W+IW+lQ25NuR0HyrIjvwv" +
  "3h+A+QB+3n4Zgy1BzddzpuiYVHvVQgucoiFR/fXdYifGlfnrv/d9MBXi+8rjOqE/" +
  "HdinJMig0dtqaNTlIFiwFqGy";

/** The test signer's certificate with its subject's name rewritten around the same key, as anyone can; base64 DER. */
export function certificateNaming(name: string): string {
  const der = atob(TEST_SIGNER_CERTIFICATE);
  const at = der.lastIndexOf("Test Signer");
  if (at < 0) throw new Error("certificateNaming: the certificate does not name Test Signer");
  // DER states lengths, so only a name as long keeps it readable.
  return btoa(der.slice(0, at) + name.padEnd("Test Signer".length).slice(0, "Test Signer".length) + der.slice(at + "Test Signer".length));
}
