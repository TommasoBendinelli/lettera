#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [[ "$1" == mac ]]; then
  MACOSX_DEPLOYMENT_TARGET=14.0 go build -trimpath -buildmode=c-archive -o ../.build/libdirect.a .
else
  dir=../android/app/src/main/jniLibs/arm64-v8a
  mkdir -p "$dir"
  ndk="${ANDROID_HOME:-$HOME/Library/Android/sdk}/ndk/28.2.13676358"
  CC="$ndk/toolchains/llvm/prebuilt/darwin-x86_64/bin/aarch64-linux-android29-clang" GOARCH=arm64 GOOS=android CGO_ENABLED=1 go build -trimpath -buildmode=c-shared -ldflags="-s -w" -o "$dir/libdirect.so" .
fi
