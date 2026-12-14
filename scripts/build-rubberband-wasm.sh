#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RB_VERSION="4.0.0"
CACHE_DIR="${ROOT_DIR}/.cache/rubberband"
TARBALL="${CACHE_DIR}/rubberband-${RB_VERSION}.tar.bz2"
SRC_DIR="${CACHE_DIR}/rubberband-${RB_VERSION}"
OUT_DIR="${ROOT_DIR}/public/wasm"
OUT_WASM="${OUT_DIR}/rubberband.wasm"

mkdir -p "${CACHE_DIR}" "${OUT_DIR}"

if [ ! -f "${TARBALL}" ]; then
  echo "Downloading Rubber Band Library v${RB_VERSION} (GPL-2.0-or-later)..."
  curl -fsSL "https://breakfastquay.com/files/releases/rubberband-${RB_VERSION}.tar.bz2" -o "${TARBALL}"
fi

if [ ! -d "${SRC_DIR}" ]; then
  tar -xjf "${TARBALL}" -C "${CACHE_DIR}"
fi

echo "Compiling RubberBandSingle.cpp -> ${OUT_WASM} ..."
em++ \
  -I"${SRC_DIR}/rubberband" \
  -O3 -fno-rtti \
  -s STANDALONE_WASM=1 \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=16777216 \
  -s FILESYSTEM=0 \
  -s ASSERTIONS=0 \
  --no-entry \
  -s EXPORTED_FUNCTIONS='["_malloc","_free","_rubberband_new","_rubberband_delete","_rubberband_reset","_rubberband_set_time_ratio","_rubberband_set_max_process_size","_rubberband_get_preferred_start_pad","_rubberband_get_start_delay","_rubberband_available","_rubberband_retrieve","_rubberband_get_samples_required","_rubberband_process"]' \
  "${SRC_DIR}/single/RubberBandSingle.cpp" \
  -o "${OUT_WASM}"

ls -lh "${OUT_WASM}"
