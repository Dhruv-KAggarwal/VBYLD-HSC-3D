#!/bin/bash
# Builds the two engines the Mac app carries, into engines/ffmpeg and
# engines/colmap. Needs Homebrew; run from the project root on an Apple chip.
#
# Both are built here for their licences as much as for portability:
#   FFmpeg  without --enable-gpl, so it stays LGPL. Homebrew's is GPL.
#   COLMAP  without SiftGPU (non-profit use only), LSD (AGPL) and CGAL (GPL).
#           All three are optional and Skyforge uses none of them on a Mac.
set -euo pipefail

FFMPEG=8.1
FFMPEG_SHA=b072aed6871998cce9b36e7774033105ca29e33632be5b6347f3206898e0756a
COLMAP=4.2.0
ROOT=$PWD
WORK=${WORK:-$ROOT/tmp/mac-engines}
JOBS=$(sysctl -n hw.ncpu)
export MACOSX_DEPLOYMENT_TARGET=15.0
mkdir -p "$WORK"

if [ ! -x engines/ffmpeg/bin/ffmpeg ]; then
  brew install pkgconf webp
  curl -fsSL -o "$WORK/ffmpeg.tar.xz" "https://ffmpeg.org/releases/ffmpeg-$FFMPEG.tar.xz"
  echo "$FFMPEG_SHA  $WORK/ffmpeg.tar.xz" | shasum -a 256 -c -
  tar -xf "$WORK/ffmpeg.tar.xz" -C "$WORK"
  cd "$WORK/ffmpeg-$FFMPEG"
  ./configure --prefix="$WORK/ffmpeg-out" --disable-autodetect --disable-doc --disable-ffplay --disable-debug \
    --enable-videotoolbox --enable-audiotoolbox --enable-zlib --enable-libwebp
  make -j"$JOBS"
  make install
  cd "$ROOT"
  mkdir -p engines/ffmpeg/bin
  cp "$WORK"/ffmpeg-out/bin/{ffmpeg,ffprobe} engines/ffmpeg/bin/
  cp "$WORK/ffmpeg-$FFMPEG/COPYING.LGPLv2.1" engines/ffmpeg/
  node tools/mac/bundle-libs.mjs engines/ffmpeg
fi

if [ ! -x engines/colmap/bin/colmap ]; then
  brew install cmake ninja boost eigen openimageio metis glog gflags ceres-solver suite-sparse sqlite glew curl openssl@3 libomp
  git clone --depth 1 --branch "$COLMAP" https://github.com/colmap/colmap.git "$WORK/colmap"
  cmake -S "$WORK/colmap" -B "$WORK/colmap-build" -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_PREFIX_PATH="$(brew --prefix libomp);$(brew --prefix sqlite);$(brew --prefix openssl@3)" \
    -DCUDA_ENABLED=OFF -DGUI_ENABLED=OFF -DOPENGL_ENABLED=OFF -DONNX_ENABLED=OFF -DCGAL_ENABLED=OFF \
    -DLSD_ENABLED=OFF -DTESTS_ENABLED=OFF -DCCACHE_ENABLED=OFF
  cmake --build "$WORK/colmap-build" -j "$JOBS"
  mkdir -p engines/colmap/bin
  cp "$(find "$WORK/colmap-build" -type f -name colmap -perm -u+x | head -1)" engines/colmap/bin/colmap
  cp "$WORK/colmap/COPYING.txt" engines/colmap/ 2>/dev/null || cp "$WORK"/colmap/LICENSE* engines/colmap/
  node tools/mac/bundle-libs.mjs engines/colmap
fi

engines/ffmpeg/bin/ffmpeg -hide_banner -version | head -2
engines/colmap/bin/colmap help | head -4
