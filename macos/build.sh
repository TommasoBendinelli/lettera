#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build
app=".build/native/Lettera.app"
res="$app/Contents/Resources"
bin="$app/Contents/MacOS"
mkdir -p "$res/ui" "$bin" .build/App.iconset
cp macos/Info.plist "$app/Contents/"
cp ui/* "$res/ui"
./direct/build.sh mac
python3 - <<'PY'
import subprocess,io
from PIL import Image,ImageDraw
data=subprocess.check_output(['rsvg-convert','-w','700','ui/logo.svg'])
im=Image.new('RGBA',(1024,1024))
ImageDraw.Draw(im).rounded_rectangle((92,92,932,932),184,'white')
im.alpha_composite(Image.open(io.BytesIO(data)),(162,162))
for n in (16,32,128,256,512):
    for k in (1,2):
        im.resize((n*k,n*k),Image.Resampling.LANCZOS).save('.build/App.iconset/icon_%dx%d%s.png'%(n,n,'@2x' if k==2 else ''))
PY
iconutil --convert icns .build/App.iconset -o "$res/AppIcon.icns"
swiftc -swift-version 5 -target "$(uname -m)-apple-macos14.0" -O -import-objc-header .build/libdirect.h .build/libdirect.a -framework Security -framework CoreFoundation -framework SystemConfiguration macos/Direct.swift macos/main.swift -o "$bin/TideMail"
identity="${LETTERA_SIGN_IDENTITY:--}"
codesign -f -s "$identity" "$app"
codesign --verify --deep --strict "$app"
if [[ "${1:-}" == install ]];then
  dest="$HOME/Applications/Lettera.app"
  # It was called Tide Mail until 30 December 2026. The bundle ID and the data folder keep that name.
  for old in "$dest" "$HOME/Applications/Tide Mail.app";do
    if [ -d "$old" ];then
      backup="$(mktemp -d .build/previous.XXXXXX)"
      mv "$old" "$backup/TideMail.bundle"
    fi
  done
  ditto "$app" "$dest"
  codesign --verify --deep --strict "$dest"
  # Only the installed app may own lettera: links.
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -u "$PWD/$app" || true
  rm -rf "$app"
fi
