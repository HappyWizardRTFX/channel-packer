# Channel Packer

Channel Packer is a Windows desktop app for packing texture channels. Connect images, masks, and math nodes to an **Output**, then export the result as a texture.

## Quick start

1. Install Channel Packer on Windows x64. Open **Rock_01 demo** to try a worked example, or use **New** for a fresh graph with an **Output**.
2. Drop textures from Explorer onto the graph or into **Library**. You can also copy a picture in a browser and press **Ctrl+V** over the graph to add an Image node. Right-click the graph, click **+ Node**, or press **Tab** to open the searchable list of nodes.
3. Connect an image or a processing node to **Output**. An **RGBA** or **RGB** bundle dropped onto the **RGBA** input fills its matching channels. A bundle dropped onto an individual input, such as **G**, takes only that channel.
4. Select **Output**, choose a format and the **Save to** folder, and click **Export**. Use **Ctrl+E** for the selected output and **Ctrl+Shift+E** for all outputs.

The preview follows the selection. Click the play button on any node to pin it and keep its live result visible while editing the graph. Click the same button again to unpin. The **A** tab shows alpha or mask values in grayscale. For Output, RGB and individual color tabs show the channel data prepared for export. The RGBA view blends the texture for alpha-capable formats and shows the opaque RGB result for JPEG. Hover over **Straight alpha** for three seconds to compare the stored RGB, alpha, and composite of the same feathered texture.

## Graph controls

| Action | Default shortcut |
| --- | --- |
| Paste a copied image | **Ctrl+V** in the graph |
| Add a node | Right-click the graph, **Tab**, or **+ Node** |
| Create a specific node | Hold its key and left-click empty graph space |
| Disconnect a pin | **Alt** + left-click the pin |
| Cut several wires | Hold **T** and left-drag across the wires. Release the mouse to apply |
| Cancel a wire cut | **Esc** while dragging |
| Undo / redo | **Ctrl+Z** / **Ctrl+Shift+Z** or **Ctrl+Y** |
| New / save / open project | **New**, **Save**, **Open** or **Ctrl+N**, **Ctrl+S**, **Ctrl+O** |
| Adjust an inline number | Left-drag to adjust. Hold **Shift** to move faster. Click and type for an exact value |
| Restore a parameter default | **Ctrl** + left-click the control, or use its reset icon |
| Delete selection | **Delete** or **Backspace** |
| Fit graph / pan | **F** / middle-button drag or **Space** + drag |
| Edit an unconnected Output fill | Click to cycle 0, 0.5, and 1. Right-click or use **Shift+Enter** for an exact value |

| Key + left click | Node | Key + left click | Node |
| --- | --- | --- | --- |
| G | Multiply | A | Add |
| E | Power | X | Lerp |
| R | Subtract | D | Divide |
| Q | Shapes | T | Transform |
| W | Output | C | Radial Coordinates |
| S | Posterize | Z | Image from file |
| O | One Minus | | |

Change the keys in **Settings → Graph shortcuts**. A short **T** click creates Transform, and a **T** drag cuts wires. One undo restores every wire cut in that stroke.

## Nodes

- **Radial Coordinates** maps a horizontal strip around a ring. Use **Vertical strip** for a vertical source. **Twist** starts at 100%. Higher values twist the interior while the outer edge stays aligned.
- **Transform** has sliders and numeric fields for **Size**, **Rotation**, **Offset X**, and **Offset Y**. Size 50% halves both dimensions. Positive rotation is clockwise, and positive offsets move right and down. **Clamp** clears pixels outside the texture bounds. With Clamp off, the texture repeats. Older **UV Scale** nodes load as Transform.
- **Shapes** generates a single-channel mask. Choose **Circle**, **Square**, or **Line**. **Size** uses the shorter side of the canvas. **Size X** and **Size Y** set independent scales on top of it. **Softness** fades the edge inward and **Invert** swaps inside and outside.
  - **Circle** accepts 0 **Corners** for a smooth circle or 3–64 for a regular polygon. Use 3 for a triangle, 4 for a diamond, and 6 for a hexagon.
  - **Square** is axis-aligned. Adjust **Size X** or **Size Y** to make a rectangle.
  - **Line** has a **Vertical line** checkbox and **Thickness**. Size controls length, and Thickness sets width as a percentage of the length before the X/Y scales. Softness fades the two long sides, and the ends stay sharp.
  - Legacy Circle Mask nodes open as smooth shapes with their size, softness, inversion, and wires preserved. Reopening a project saved with Shapes requires 0.2.1 or later.
- **One Minus** inverts each connected value using `1 − x`. On **RGBA**, it inverts the three colors and preserves transparency. Enable **Invert alpha** to invert all four channels. An **RGB** input produces opaque color. A single channel or mask produces an inverted grayscale value, and signed or HDR values remain available to downstream nodes.
- **Posterize** turns a gradient into 2–64 discrete levels per channel. The default is six.
- **Add**, **Power**, **Multiply**, **Lerp**, **Subtract**, and **Divide** work on individual channels or masks. An RGB or RGBA bundle uses its R channel when dropped on a math input. Unconnected inputs accept numeric constants. Multiply combines a channel with a mask pixel by pixel. Power with exponent 2 maps 0.5 to 0.25 and 2 to 4. Lerp uses A at Alpha 0 and B at Alpha 1. It also lets Alpha extrapolate beyond that range.

## Image formats

Use **Copy image** in your browser when copying a web picture. In Channel Packer, press **Ctrl+V** with the pointer over the graph. The selected Image node is ready to preview and wire. Original clipboard image bytes are stored in the Windows Pictures folder under `Channel Packer/Clipboard`. Pasting the same bytes again adds another node and reuses the source file. **Save a Copy with Textures** includes these sources when you move a project.

**Import** supports PNG/APNG, JPEG/JPE/JFIF, TGA, TIFF, EXR, flattened PSD, DDS, WebP, BMP/DIB, GIF, ICO, Radiance HDR/RGBE, Netpbm, QOI, Farbfeld, and SVG/SVGZ. DDS reads the full-resolution image of a single 2D texture, including common DXT and BC formats. Animated files open as a still. SVG is rasterized at its declared size using embedded resources. Windows codecs supply JPEG XR and may add AVIF, HEIF, and camera RAW to the same importer. The corresponding decoder must be installed and able to decode the particular file. System codec input is converted to 8-bit RGBA.

**Export** provides PNG and TIFF at 8 or 16 bits, TGA at 8 bits, EXR at 16-bit half or 32-bit float, and JPEG at quality 80, 90, or 95. JPEG uses the .jpg extension and stores RGB. Choose PNG to retain alpha. Floating-point EXR preserves values outside 0–1. TIFF records whether the export uses straight or premultiplied alpha.

Set Output size to **Source** to use the dimensions of the connected image with the largest pixel count. Graphs containing only constants or masks use 1024×1024 by default. Use **Save** for the editable .cpk project. Project files have a 16 MiB limit. To share the graph and its inputs, click **Save a Copy with Textures** beside Save and choose a destination. Send the entire copy folder. It contains `Project.cpk` and the referenced textures, including images stored in Library. Exports in the copy go to its own Packed folder. Use **Relink…** if an original source moves.

## Build and test

You need Windows x64, Node.js 22 or newer, Rust stable with the MSVC target, Visual Studio Build Tools with C++, and WebView2.

| Task | Command |
| --- | --- |
| Install JavaScript dependencies | `npm ci` |
| Build frontend | `npm run build` |
| Test graph and preview planning | `npm test` |
| Test image and project processing | `cargo test --locked --manifest-path src-tauri/Cargo.toml` |
| Start development build | `npm run tauri dev` |
| Build Windows x64 installer | `npm run tauri build -- --target x86_64-pc-windows-msvc --bundles nsis --ci --no-sign` |
| Regenerate the demo images | `npm run demo` |
| Verify the alpha guide images | `node scripts/generate-alpha-guide.mjs --check` |

The installer is written to the target release bundle's `nsis` directory. The supplied release build is unsigned. See [release notes](RELEASE_NOTES.md) for the current version and a short manual check.
