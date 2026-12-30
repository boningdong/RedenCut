#!/usr/bin/env bash
set -eu

cd "$1"
mkdir -p ../include/lame ../output/bin
cp include/lame.h ../include/lame/
cp configMS.h config.h
clang -O2 -shared -DHAVE_CONFIG_H -include stdint.h -I. -Iinclude -Ilibmp3lame \
  libmp3lame/*.c libmp3lame/vector/*.c -o ../output/bin/libmp3lame.dll \
  -Wl,--out-implib,../libmp3lame.dll.a

cd "../$2"
bash configure --target-os=mingw32 --arch=x86_64 --cc=clang --disable-x86asm \
  --enable-shared --disable-static --disable-debug --disable-doc --disable-ffplay \
  --disable-autodetect --disable-gpl --disable-nonfree --disable-version3 \
  --enable-libmp3lame --extra-cflags=-I../include --extra-ldflags=-L..
make -j"$3" ffmpeg.exe ffprobe.exe
cp ffmpeg.exe ffprobe.exe lib*/*-[0-9]*.dll ../output/bin/
make install-headers prefix="$PWD/../output/sdk"
mkdir -p ../output/sdk/lib
cp lib*/lib*.dll.a ../output/sdk/lib/
