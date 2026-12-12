# Releasing and signing

## Version bump

Update all three places before tagging:

- `package.json` → `version`
- `android/app/build.gradle` → `versionCode` (increment) and `versionName`
- `desktop/package.json` → `version`

Then update `docs/RELEASE-NOTES-0.7.0.md`, commit, push, and create the tag /
GitHub pre-release.

## Signing secrets

Configure these in the repository's Actions secrets. Nothing is committed.

### Android (required for a signed APK)

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | base64 of the release `.keystore` (PKCS12) |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | key alias, e.g. `sinan` |
| `ANDROID_KEY_PASSWORD` | key password |

If these are missing, CI falls back to a debug-signed APK and prints a warning.
The release keystore must be backed up offline; losing it means existing users
cannot upgrade in place.

### Windows (optional)

| Secret | Value |
|---|---|
| `WINDOWS_CSC_LINK` | base64 `.pfx`, a file path, or a URL |
| `WINDOWS_CSC_KEY_PASSWORD` | certificate password |

Used by both the desktop Electron build and the server Inno Setup installer.
Without it, both `.exe` files remain unsigned and SmartScreen will warn.

### macOS desktop (optional)

| Secret | Value |
|---|---|
| `MACOS_CSC_LINK` | base64 `.p12` with a **Developer ID Application** certificate |
| `MACOS_CSC_KEY_PASSWORD` | certificate password |
| `APPLE_ID` | Apple ID used for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | app-specific password |
| `APPLE_TEAM_ID` | Apple Developer team ID |

Notarization runs only when `MACOS_CSC_LINK` and `APPLE_ID` are both present.

### macOS server package (optional)

| Secret | Value |
|---|---|
| `MACOS_INSTALLER_CSC_LINK` | base64 `.p12` with a **Developer ID Installer** certificate |
| `MACOS_INSTALLER_CSC_KEY_PASSWORD` | certificate password |

The `.pkg` is signed with `productsign`; it is notarized when `APPLE_ID` is set.

## Finalizing a release

The CI workflows produce the Android, desktop and server archives. The three
server installers (`.deb`, `.pkg`, Windows `.exe`) are uploaded by
`build-server-installers.yml`. After every asset is on the release page:

```bash
# 1. Download all assets into a clean directory
mkdir -p /tmp/sinan-release && cd /tmp/sinan-release
gh release download vX.Y.Z -R Zliqingyu/sinan-pub

# 2. Recompute checksums over every asset and sign them
GNUPGHOME=~/sinan-home/signing/gnupg \
SINAN_GPG_KEY=<fingerprint> \
SINAN_GPG_PASSPHRASE_FILE=~/sinan-home/signing/gpg-passphrase.txt \
bash scripts/finalize-release.sh /tmp/sinan-release

# 3. Upload the checksums and signature
gh release upload vX.Y.Z /tmp/sinan-release/SHA256SUMS \
  /tmp/sinan-release/SHA256SUMS.asc -R Zliqingyu/sinan-pub --clobber
```

Verify the result:

```bash
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS
```

The release GPG public key lives in `docs/signing-key.asc`. Its fingerprint is
listed in `README.md` and `SECURITY.md`.
