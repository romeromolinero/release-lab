#!/usr/bin/env bash
# Exercise the real 3.3.4 wrapper with two tiny, local fixture archives.
set -euo pipefail

lab=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# Use fresh local fixtures even if the parent shell defines archiver options.
unset ZIPOPT UNZIP UNZIPOPT TAR_OPTIONS GZIP
for tool in zip unzip tar gzip curl sha256sum grep tr; do
    command -v "$tool" >/dev/null || { echo "Missing command: $tool" >&2; exit 2; }
done

work=$(mktemp -d /tmp/wrapper-demo.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
mkdir -p fixture/bin tools .mvn/wrapper
cp "$lab/vendor/apache-maven-wrapper/only-mvnw" mvnw

# The executable is a stand-in. Only the wrapper's bootstrap is under test.
printf '%s\n' '#!/bin/sh' 'echo "fixture started"' > fixture/bin/mvn
chmod +x fixture/bin/mvn
zip -qr fixture-bin.zip fixture
tar -czf fixture-bin.tar.gz fixture
checksum=$(sha256sum fixture-bin.zip)
printf 'distributionUrl=file://%s/fixture-bin.zip\ndistributionSha256Sum=%s\n' \
    "$work" "${checksum%% *}" > .mvn/wrapper/maven-wrapper.properties

# Limit the child process to specific tools. The host PATH is left alone.
for tool in uname dirname basename tr mktemp mkdir rm sha256sum mv gzip tar; do
    ln -s "$(type -P "$tool")" "tools/$tool"
done

# Record which local archive the wrapper actually requested.
cat > tools/curl <<'SH'
#!/bin/sh
exec "$LAB_CURL" --disable --proto '=file' --write-out 'archive=%{url_effective}\n' "$@"
SH
chmod +x tools/curl

run_wrapper() {
    local home="$work/$1"
    mkdir -p "$home"
    env -i PATH="$work/tools" HOME="$home" MAVEN_USER_HOME="$home/.m2" \
        TMPDIR="$work" LAB_CURL="$(type -P curl)" /bin/sh ./mvnw
}

require_line() {
    if ! grep -Fxq -- "$2" "$1"; then
        echo "Expected to find: $2" >&2
        cat "$1" >&2
        exit 1
    fi
}

if run_wrapper without-unzip > first.log 2>&1; then
    echo "Expected the wrapper to reject a different archive." >&2
    exit 1
fi
require_line first.log "archive=file://$work/fixture-bin.tar.gz"
require_line first.log "Error: Failed to validate Maven distribution SHA-256, your Maven distribution might be compromised."
if grep -Fxq "fixture started" first.log; then
    echo "The fixture must never run after a checksum failure." >&2
    exit 1
fi
echo "PASS 1/2   without unzip   tar.gz requested   checksum rejected as expected"

ln -s "$(type -P unzip)" tools/unzip
run_wrapper with-unzip > second.log 2>&1 || { cat second.log >&2; exit 1; }
require_line second.log "archive=file://$work/fixture-bin.zip"
require_line second.log "fixture started"
echo "PASS 2/2   with unzip      zip requested      checksum verified and fixture started"
