#!/bin/bash
# build-dual.sh - Dual build system for gegl.wasm (GPL isolation architecture)
#
# Copyright (c) 2003-2024 GEGL Contributors
# Copyright (c) 2025 Superstruct Ltd, New Zealand
# Licensed under GPL-3+
#
# Note: GEGL uses GPL isolation - builds as independent MAIN_MODULE only

set -euo pipefail

VARIANT="${1:-all}"
BUILD_DIR="${BUILD_DIR:-./build-dual}"
INSTALL_PREFIX="${INSTALL_PREFIX:-./install}"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
log_warning() { echo -e "${YELLOW}[WARNING]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

# Check dependencies and build prerequisites
check_prerequisites() {
    log_info "Checking GEGL build prerequisites..."

    if ! command -v emcc &> /dev/null; then
        log_error "Emscripten not found. Please install and activate EMSDK."
        exit 1
    fi

    if ! command -v meson &> /dev/null; then
        log_error "Meson build system not found. Please install meson."
        exit 1
    fi

    # Check for required WASM dependencies
    local deps=("babl" "glib" "libpng" "cairo" "pango")
    for dep in "${deps[@]}"; do
        if [ ! -f "../${dep}.wasm/install/wasm/${dep}-side.wasm" ]; then
            log_warning "Building ${dep}.wasm dependency..."
            cd "../${dep}.wasm" && ./build-dual.sh side && cd -
        fi
    done

    log_success "Prerequisites check completed"
}

# Configure meson for WebAssembly build
configure_meson() {
    log_info "Configuring meson for WebAssembly..."

    # Create cross-compilation file for Emscripten
    cat > emscripten-cross.txt << 'EOF'
[binaries]
c = 'emcc'
cpp = 'em++'
ar = 'emar'
strip = 'emstrip'
pkg-config = 'pkg-config'

[host_machine]
system = 'emscripten'
cpu_family = 'wasm32'
cpu = 'wasm32'
endian = 'little'

[properties]
pkg_config_path = '../babl.wasm/install/lib/pkgconfig:../glib.wasm/install/lib/pkgconfig:../cairo.wasm/install/lib/pkgconfig:../pango.wasm/install/lib/pkgconfig'
EOF

    # Configure with minimal dependencies for WebAssembly
    CFLAGS="-O3 -flto -msimd128 -DGEGL_WASM_BUILD=1" \
    LDFLAGS="-O3 -flto -msimd128 -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=GeglModule -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=134217728 -sMAXIMUM_MEMORY=1073741824" \
    PKG_CONFIG_PATH="../babl.wasm/install/lib/pkgconfig:../glib.wasm/install/lib/pkgconfig:../cairo.wasm/install/lib/pkgconfig:../pango.wasm/install/lib/pkgconfig" \
    meson setup "${BUILD_DIR}-main" . \
        --cross-file=emscripten-cross.txt \
        --prefix="${PWD}/${INSTALL_PREFIX}" \
        --buildtype=release \
        -Dintrospection=false \
        -Dvapi=false \
        -Ddocs=false \
        -Dworkshop=false \
        -Dlua=disabled \
        -Dpygobject=false \
        -Dlensfun=disabled \
        -Djasper=disabled \
        -Dgexiv2=disabled \
        -Dlibjpeg=disabled \
        -Dopenexr=disabled \
        -Dtiff=disabled \
        -Dwebp=disabled \
        -Dsdl2=disabled
}

# Build MAIN_MODULE for GPL isolation (iframe deployment)
build_main_module() {
    log_info "Building gegl-main.js for GPL iframe isolation..."
    mkdir -p "${BUILD_DIR}-main"

    # Configure meson if not done
    if [ ! -d "${BUILD_DIR}-main" ] || [ ! -f "${BUILD_DIR}-main/build.ninja" ]; then
        configure_meson
    fi

    cd "${BUILD_DIR}-main"

    # Build with meson/ninja
    ninja -j$(nproc)

    # The built libraries will be in the build directory
    # Copy essential files to install directory
    mkdir -p "../${INSTALL_PREFIX}/wasm"

    # Find the main GEGL library/executable
    if [ -f "gegl/gegl" ]; then
        cp "gegl/gegl" "../${INSTALL_PREFIX}/wasm/gegl-main.js"
        cp "gegl/gegl.wasm" "../${INSTALL_PREFIX}/wasm/gegl-main.wasm" 2>/dev/null || true
    elif [ -f "bin/gegl" ]; then
        cp "bin/gegl" "../${INSTALL_PREFIX}/wasm/gegl-main.js"
        cp "bin/gegl.wasm" "../${INSTALL_PREFIX}/wasm/gegl-main.wasm" 2>/dev/null || true
    fi

    # Also build libgegl as a library
    if [ -f "gegl/libgegl-0.4.so" ]; then
        emcc gegl/libgegl-0.4.so \
            -O3 -flto -msimd128 \
            -sMODULARIZE=1 \
            -sEXPORT_ES6=1 \
            -sEXPORT_NAME="GeglLibModule" \
            -sEXPORTED_FUNCTIONS='["_gegl_init","_gegl_exit","_gegl_operation_new","_gegl_buffer_new","_gegl_buffer_get","_gegl_buffer_set","_gegl_node_new","_gegl_node_connect_to","_gegl_node_process"]' \
            -sEXPORTED_RUNTIME_METHODS='["cwrap","ccall","UTF8ToString","HEAPU8","malloc","free"]' \
            -sALLOW_MEMORY_GROWTH=1 \
            -sINITIAL_MEMORY=134217728 \
            -sMAXIMUM_MEMORY=1073741824 \
            -o "../${INSTALL_PREFIX}/wasm/gegl-lib-main.js"
    fi

    log_success "MAIN_MODULE: ${INSTALL_PREFIX}/wasm/gegl-main.js"
    cd ..
}

# Note: GEGL cannot build SIDE_MODULE due to GPL-3+ license
# It must run as independent MAIN_MODULE in iframe isolation
build_side_module() {
    log_warning "GEGL is GPL-3+ licensed - SIDE_MODULE build not permitted"
    log_warning "Use iframe isolation with MAIN_MODULE instead"
    return 0
}

# Package for iframe deployment
package_for_deployment() {
    log_info "Packaging GEGL for iframe deployment..."

    mkdir -p "${INSTALL_PREFIX}/iframe"

    # Create iframe loader HTML
    cat > "${INSTALL_PREFIX}/iframe/gegl.html" << 'EOF'
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>GEGL WebAssembly</title>
    <style>
        body { margin: 0; padding: 20px; font-family: Arial, sans-serif; }
        #status { padding: 10px; background: #f0f0f0; margin-bottom: 20px; }
        #canvas { border: 1px solid #ccc; }
        .error { color: red; }
        .success { color: green; }
    </style>
</head>
<body>
    <div id="status">Loading GEGL...</div>
    <canvas id="canvas" width="800" height="600"></canvas>

    <script type="module">
        import GeglModule from './gegl-main.js';

        let gegl = null;
        const status = document.getElementById('status');
        const canvas = document.getElementById('canvas');

        try {
            status.textContent = 'Initializing GEGL WebAssembly...';

            gegl = await GeglModule({
                canvas: canvas,
                print: (text) => console.log('GEGL:', text),
                printErr: (text) => console.error('GEGL:', text)
            });

            status.innerHTML = '<span class="success">✅ GEGL loaded successfully</span>';
            status.innerHTML += '<br>Ready for image processing operations';

            // Setup postMessage communication
            window.addEventListener('message', (event) => {
                if (event.data.type === 'gegl-operation') {
                    handleGeglOperation(event.data);
                }
            });

            // Notify parent that GEGL is ready
            parent.postMessage({
                type: 'gegl-ready',
                functions: ['load_image', 'apply_filter', 'export_image']
            }, '*');

        } catch (error) {
            status.innerHTML = `<span class="error">❌ Failed to load GEGL: ${error.message}</span>`;
            console.error('GEGL initialization error:', error);
        }

        function handleGeglOperation(data) {
            try {
                switch (data.operation) {
                    case 'load_image':
                        // Handle image loading
                        break;
                    case 'apply_filter':
                        // Handle filter application
                        break;
                    case 'export_image':
                        // Handle image export
                        break;
                    default:
                        throw new Error(`Unknown operation: ${data.operation}`);
                }
            } catch (error) {
                parent.postMessage({
                    type: 'gegl-error',
                    error: error.message,
                    operation: data.operation
                }, '*');
            }
        }
    </script>
</body>
</html>
EOF

    # Copy WASM files to iframe directory
    cp "${INSTALL_PREFIX}/wasm/"*.js "${INSTALL_PREFIX}/iframe/" 2>/dev/null || true
    cp "${INSTALL_PREFIX}/wasm/"*.wasm "${INSTALL_PREFIX}/iframe/" 2>/dev/null || true

    log_success "Iframe package: ${INSTALL_PREFIX}/iframe/"
}

case "$VARIANT" in
    side) build_side_module ;;
    main) check_prerequisites && build_main_module && package_for_deployment ;;
    all) check_prerequisites && build_main_module && package_for_deployment ;;
    clean) rm -rf "${BUILD_DIR}"* "${INSTALL_PREFIX}" emscripten-cross.txt ;;
    *) echo "Usage: $0 [side|main|all|clean]"; exit 1 ;;
esac