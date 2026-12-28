#!/usr/bin/env bash
# Builds the signed DionStudios Android APK from the web build in dist/.
# Needs: JDK 17, Android SDK build-tools 34.0.0 and platform android-34.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AND="$ROOT/android"
SDK="${ANDROID_SDK_ROOT:-/tmp/android-build/sdk}"
export JAVA_HOME="${JAVA_HOME:-/tmp/android-build/jdk17}"
export PATH="$JAVA_HOME/bin:$SDK/build-tools/34.0.0:$SDK/cmdline-tools/latest/bin:$PATH"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-34/android.jar"
VERSION_NAME="2.0.0"
VERSION_CODE="2"

if [ ! -f "$ROOT/dist/index.html" ]; then
  echo "dist/ is missing. Run: npm run build" >&2
  exit 1
fi

# 1. Icons (web + android)
python3 "$ROOT/scripts/gen_icons.py"

# 2. Signing key. Keep android/signing/ private and back it up.
SIGN="$AND/signing"
mkdir -p "$SIGN"
if [ ! -f "$SIGN/keystore.properties" ]; then
  PASS="$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 24)"
  printf 'storePassword=%s\nkeyPassword=%s\nalias=dionstudios\n' "$PASS" "$PASS" > "$SIGN/keystore.properties"
  chmod 600 "$SIGN/keystore.properties"
fi
# shellcheck disable=SC1091
source "$SIGN/keystore.properties"
if [ ! -f "$SIGN/dionstudios-release.jks" ]; then
  keytool -genkeypair -v -keystore "$SIGN/dionstudios-release.jks" -alias "$alias" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$storePassword" -keypass "$keyPassword" \
    -dname "CN=DionStudios, OU=Video Editor, O=DionStudios, L=Swakopmund, C=NA" >/dev/null
  chmod 600 "$SIGN/dionstudios-release.jks"
  echo "Created signing key: $SIGN/dionstudios-release.jks"
fi

# 3. Bundle the web build as app assets
rm -rf "$AND/assets/www" "$AND/gen" "$AND/classes" "$AND/dexout"
mkdir -p "$AND/assets/www"
(cd "$ROOT/dist" && tar cf - --exclude=./download --exclude=./api .) | (cd "$AND/assets/www" && tar xf -)
cp "$ROOT/public/version.json" "$AND/assets/www/version.json"

# 4. Compile resources + assets
rm -rf "$AND/build"
mkdir -p "$AND/build/gen" "$AND/build/classes" "$AND/build/dexout"
aapt2 compile --dir "$AND/res" -o "$AND/build/res.zip"
aapt2 link -o "$AND/build/app-unsigned.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$AND/AndroidManifest.xml" \
  -A "$AND/assets/www" \
  -R "$AND/build/res.zip" \
  --java "$AND/build/gen" \
  --min-sdk-version 26 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" \
  --auto-add-overlay

# 5. Compile Java and dex
find "$AND/java" "$AND/build/gen" -name '*.java' > "$AND/build/sources.txt"
javac -source 11 -target 11 -Xlint:-options -nowarn \
  -classpath "$ANDROID_JAR" \
  -d "$AND/build/classes" @"$AND/build/sources.txt"
find "$AND/build/classes" -name '*.class' > "$AND/build/classes.txt"
d8 --lib "$ANDROID_JAR" --release --min-api 26 --output "$AND/build/dexout" @"$AND/build/classes.txt"

# 6. Add the dex, align and sign
(cd "$AND/build/dexout" && zip -q "$AND/build/app-unsigned.apk" classes.dex)
zipalign -f 4 "$AND/build/app-unsigned.apk" "$AND/build/app-aligned.apk"
apksigner sign --ks "$SIGN/dionstudios-release.jks" --ks-key-alias "$alias" \
  --ks-pass "pass:$storePassword" --key-pass "pass:$keyPassword" \
  --out "$AND/build/DionStudios-$VERSION_NAME.apk" "$AND/build/app-aligned.apk"
apksigner verify --print-certs "$AND/build/DionStudios-$VERSION_NAME.apk" | head -4

# 7. Publish the APK into the site
mkdir -p "$ROOT/public/download" "$ROOT/dist/download"
cp "$AND/build/DionStudios-$VERSION_NAME.apk" "$ROOT/public/download/dionstudios.apk"
cp "$AND/build/DionStudios-$VERSION_NAME.apk" "$ROOT/dist/download/dionstudios.apk"
ls -la "$ROOT/public/download/dionstudios.apk"
echo "APK ready: $AND/build/DionStudios-$VERSION_NAME.apk"
