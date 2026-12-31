#!/bin/zsh
# Build the Bird Strike app and upload it to TestFlight. The game itself is the website, so this is
# only needed when something in ios/ changes.
# Usage: TEAM=<Apple team id> BUNDLE=<app id> ios/testflight.sh [--no-upload]
# Needs Xcode signed in to that team, and (to upload) an App Store Connect app with that app id.
set -e
cd "$(dirname "$0")"
: "${TEAM:?set TEAM}" "${BUNDLE:?set BUNDLE}"
dest=upload; [[ "$1" == "--no-upload" ]] && dest=export
build=$(date +%Y%m%d%H%M); out=build; rm -rf "$out"; mkdir -p "$out"
xcodebuild -project BirdStrike.xcodeproj -scheme BirdStrike -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$out/BirdStrike.xcarchive" \
  DEVELOPMENT_TEAM="$TEAM" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE" CURRENT_PROJECT_VERSION="$build" \
  -allowProvisioningUpdates archive > "$out/archive.log" 2>&1 \
  || { grep -E 'error:' "$out/archive.log" | head -20; echo "Archive failed: ios/$out/archive.log" >&2; exit 1; }
cat > "$out/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$dest</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
EOF
xcodebuild -exportArchive -archivePath "$out/BirdStrike.xcarchive" -exportOptionsPlist "$out/ExportOptions.plist" \
  -exportPath "$out/export" -allowProvisioningUpdates > "$out/export.log" 2>&1 \
  || { grep -iE 'error' "$out/export.log" | head -20; echo "Failed: ios/$out/export.log" >&2; exit 1; }
echo "Done ($dest), build $build"
