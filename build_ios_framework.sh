#!/usr/bin/env bash
set -euo pipefail

PIKA_SRC="${1:?usage: build_ios_framework.sh <Pikafish-source-dir> <output-framework-dir>}"
FRAMEWORK="${2:?usage: build_ios_framework.sh <Pikafish-source-dir> <output-framework-dir>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$PIKA_SRC/src"
mkdir -p "$(dirname "$FRAMEWORK")"
OUT="$(cd "$(dirname "$FRAMEWORK")" && pwd)/$(basename "$FRAMEWORK")"

[[ -d "$SRC" ]] || { echo "Pikafish src directory not found: $SRC" >&2; exit 2; }
rm -rf "$OUT"
mkdir -p "$OUT"

SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
CXX="$(xcrun --sdk iphoneos --find clang++)"

# The upstream command loop reads std::cin and writes std::cout. The bridge
# hosts that loop on a worker thread with private stream buffers.
python3 - "$SRC/main.cpp" <<'PY'
from pathlib import Path
import re, sys
p = Path(sys.argv[1])
s = p.read_text()
s2, n = re.subn(r'\bint\s+main\s*\(\s*int\s+argc\s*,\s*char\s*\*\s*argv\s*\[\s*\]\s*\)(?=\s*\{)',
                'int pikafish_engine_main(int argc, char* argv[])', s)
if n != 1:
    raise SystemExit(f"expected one upstream main() definition, found {n}")
p.write_text(s2)
PY
cat > "$SRC/main_shim.cpp" <<'CPP'
extern int pikafish_engine_main(int argc, char* argv[]);
int main(int argc, char* argv[]) { return pikafish_engine_main(argc, argv); }
CPP

# Pull the exact NNUE network selected by the upstream source tree.
make -C "$SRC" net

COMMON="-target arm64-apple-ios15.0 -isysroot $SDK -O3 -fPIC -fno-exceptions -std=c++17 -stdlib=libc++"
LINK="-target arm64-apple-ios15.0 -isysroot $SDK -stdlib=libc++"

# apple-silicon selects arm64 for Apple Clang; dotprod=no keeps the binary
# compatible with baseline ARM64 devices. optimize=no keeps ordinary objects.
make -C "$SRC" -j"$(sysctl -n hw.logicalcpu)" build \
  ARCH=apple-silicon dotprod=no COMP=clang optimize=no \
  CXX="$CXX" ENV_CXXFLAGS="$COMMON" ENV_LDFLAGS="$LINK"

OBJECTS=()
for obj in "$SRC"/*.o; do
  [[ -f "$obj" ]] || continue
  [[ "$obj" == */main_shim.o ]] && continue
  OBJECTS+=("$obj")
done
[[ ${#OBJECTS[@]} -gt 0 ]] || { echo "No Pikafish object files produced" >&2; exit 3; }
xcrun --sdk iphoneos libtool -static -o "$OUT/libPikafishEngine.a" "${OBJECTS[@]}"

WRAPPER_OBJ="$OUT/ASXPikafishBridge.o"
"$CXX" -target arm64-apple-ios15.0 -isysroot "$SDK" -std=c++17 -stdlib=libc++ \
  -fobjc-arc -fPIC -O2 -c "$ROOT/native/ASXPikafishBridge.mm" -o "$WRAPPER_OBJ"

"$CXX" -dynamiclib -target arm64-apple-ios15.0 -isysroot "$SDK" \
  -stdlib=libc++ -framework Foundation -pthread \
  -Wl,-install_name,@rpath/PikafishBridge.framework/PikafishBridge \
  "$WRAPPER_OBJ" -Wl,-force_load,"$OUT/libPikafishEngine.a" \
  -o "$OUT/PikafishBridge"

NET="$(find "$SRC" -maxdepth 1 -type f -name '*.nnue' | head -n 1)"
[[ -n "$NET" && -s "$NET" ]] || { echo "Pikafish NNUE network not found in $SRC" >&2; exit 4; }
cp "$NET" "$OUT/pikafish.nnue"
cp "$PIKA_SRC/Copying.txt" "$OUT/Pikafish-Copying.txt"
cp "$PIKA_SRC/AUTHORS" "$OUT/Pikafish-AUTHORS.txt"

cat > "$OUT/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>PikafishBridge</string>
<key>CFBundleIdentifier</key><string>com.asx.pikafish.bridge</string>
<key>CFBundleName</key><string>PikafishBridge</string>
<key>CFBundlePackageType</key><string>FMWK</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>MinimumOSVersion</key><string>15.0</string>
<key>CFBundleSupportedPlatforms</key><array><string>iPhoneOS</string></array>
</dict></plist>
PLIST

file "$OUT/PikafishBridge"
xcrun --sdk iphoneos lipo -info "$OUT/PikafishBridge"
xcrun --sdk iphoneos nm -gU "$OUT/PikafishBridge" | grep -q "_OBJC_CLASS_\$_ASXPikafishBridge"
rm -f "$OUT/libPikafishEngine.a" "$OUT/ASXPikafishBridge.o"
[[ -s "$OUT/pikafish.nnue" ]] || exit 5
printf 'Built framework: %s\n' "$OUT"
