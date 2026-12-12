<h1 align="center">Channel Packer</h1>

<p align="center">
  <b>A node-based texture channel packer for Windows.</b><br>
  Wire masks into R, G, B and A, preview the result live and export game-ready textures in one click.
</p>

<p align="center">
  <a href="https://github.com/HappyWizardRTFX/channel-packer/releases/latest"><img alt="Download for Windows" src="https://img.shields.io/badge/Download-Windows%20x64-2ea44f?style=for-the-badge&logo=windows"></a>
  <a href="https://github.com/HappyWizardRTFX/channel-packer/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/HappyWizardRTFX/channel-packer?style=for-the-badge&color=f5a623"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge"></a>
</p>

<p align="center">
  <img src="docs/screenshots/02-channels.png" alt="Split Channels, Combine Channels and Transform feeding an Output, with a tiled 3×3 preview" width="100%">
</p>

## Why Channel Packer

Game engines love packed textures (ORM, MRA, HMR and friends), but making them usually means juggling layers in an image editor. Channel Packer turns it into a small graph you can see and reuse:

- 🎛️ **Node graph instead of layers.** Drop textures in, connect any channel to any output slot, save the setup as a project and re-export when the sources change.
- 👀 **Live GPU preview.** Every node shows its result. View RGBA, RGB or a single channel, pin a node, and check tiling in a **3×3** view.
- 🔀 **Split and combine anything.** Pull 1–4 channels out of a texture, invert them, fill empty slots with constants, and pack them back into one RGBA image.
- 🧮 **Math and procedural nodes.** Add, Multiply, Power, Lerp, Subtract, Divide, One Minus, Posterize, Shapes, Radial Coordinates and a seamless Transform.
- ⚡ **Fast export.** **Ctrl+E** exports the current Output, **Ctrl+Shift+E** exports them all. PNG, TGA, TIFF, JPEG and EXR up to 32-bit float.
- 📂 **Reads almost everything.** PNG, JPEG, TGA, TIFF, EXR, PSD, DDS (BC/DXT), WebP, HDR, SVG and more. Paste images straight from the browser with **Ctrl+V**.

## What's new in 0.3.0

- **Quick Export** (**Ctrl+E**) and **Export all** (**Ctrl+Shift+E**) work while you edit any node. A **Default for new outputs** folder is remembered between sessions.
- **Split Channels** (**B** + click) and **Combine Channels** (**V** + click) for free channel routing with per-input inversion and fill values.
- **Transform** gets edge modes: **Seamless** (new default, blends partial repeats), **Repeat** and **Clamp**. Check joins with the new **3×3** preview.
- Safer exports: the app asks before overwriting an imported source texture.

Full details are in the [release notes](RELEASE_NOTES.md).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/01-overview.png" alt="Rock_01 demo packing AO, roughness and alpha into one MRA texture"></td>
    <td width="50%"><img src="docs/screenshots/03-transform.png" alt="Seamless Transform with a tiled 3×3 preview of the height channel"></td>
  </tr>
  <tr>
    <td align="center"><sub>The Rock_01 demo: AO, inverted roughness and alpha packed into one texture.</sub></td>
    <td align="center"><sub>Seamless Transform with the 3×3 tiling check on a single channel.</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/04-node-search.png" alt="Searchable node menu opened with Tab"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>Press <b>Tab</b> to search and add nodes, or hold a key and click to create one instantly.</sub></td>
  </tr>
</table>

## Install

1. Download `Channel-Packer-0.3.0-x64-setup.exe` from the [latest release](https://github.com/HappyWizardRTFX/channel-packer/releases/latest).
2. Optionally verify it against `SHA256SUMS.txt` from the same release.
3. Run the installer. The build is not code-signed yet, so Windows SmartScreen may ask you to confirm: click **More info → Run anyway**.

Upgrading keeps your projects and settings. Save your work and close Channel Packer first.


## Quick start

1. Install Channel Packer on Windows x64. Open **Rock_01 demo** to try a worked example, or use **New** for a fresh graph with an **Output**.
2. Drop textures from Explorer onto the graph or into **Library**. You can also copy a picture in a browser and press **Ctrl+V** over the graph to add an Image node. Right-click the graph, click **+ Node**, or press **Tab** to open the searchable list of nodes.
3. Connect an image or a processing node to **Output**. An **RGBA** or **RGB** bundle dropped onto the **RGBA** input fills its matching channels. A bundle dropped onto an individual input, such as **G**, takes only that channel.
4. Choose a file name, the **Save to** folder, and a format in the right panel. Click **Quick Export** or press **Ctrl+E**. If the folder is empty, choose it when prompted.

**Quick Export** uses the Output named above the button. Keep editing any node or pin a preview without losing that export target. With several outputs, select one in the graph or use the dropdown above the button. Click **All** or press **Ctrl+Shift+E** to export every output.

Check **Default for new outputs** below **Save to** to remember a folder across restarts. New projects and new Output nodes start there. A one-off change in another project leaves the default intact. **Use default** restores it for the current Output. Uncheck the box on the default folder to stop using it for future outputs. Existing projects keep their saved paths.

To replace routine exports without a dialog, check **Don’t ask again** when prompted. Restore confirmations in **Settings → Ask before replacing exported files**. Replacing a source texture in the current project still requires confirmation.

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
| Quick Export / export all | **Ctrl+E** / **Ctrl+Shift+E** |
| Adjust an inline number | Left-drag to adjust. Hold **Shift** to move faster. Click and type for an exact value |
| Restore a parameter default | **Ctrl** + left-click the control, or use its reset icon |
| Delete selection | **Delete** or **Backspace** |
| Fit graph / pan | **F** / middle-button drag or **Space** + drag |
| Edit an unconnected Output or Combine fill | Click to cycle 0, 0.5, and 1. Right-click or use **Shift+Enter** for an exact value |

| Key + left click | Node | Key + left click | Node |
| --- | --- | --- | --- |
| G | Multiply | A | Add |
| E | Power | X | Lerp |
| R | Subtract | D | Divide |
| Q | Shapes | T | Transform |
| W | Output | C | Radial Coordinates |
| B | Split Channels | V | Combine Channels |
| S | Posterize | Z | Image from file |
| O | One Minus | | |

Change the keys in **Settings → Graph shortcuts**. A short **T** click creates Transform, and a **T** drag cuts wires. One undo restores every wire cut in that stroke.

## Nodes

- **Split Channels** takes a texture and exposes the channels you select. Click **R**, **G**, **B**, or **A** to keep one to four outputs. A single channel previews as a grayscale mask.
- **Combine Channels** packs the chosen inputs into one **RGBA** texture. Drag a mask to any input, click **INV** to invert a connected input, or edit the fill on an empty one. Hidden colors use 0 and hidden alpha uses 1. Dropping **RGBA** on **Match channels** populates only the enabled inputs. Hiding a channel disconnects its wires. **Ctrl+Z** restores them.
- **Radial Coordinates** maps a horizontal strip around a ring. Use **Vertical strip** for a vertical source. **Twist** starts at 100%. Higher values twist the interior while the outer edge stays aligned.
- **Transform** has sliders and numeric fields for **Size**, **Rotation**, **Offset X**, and **Offset Y**. Size 50% halves both dimensions. Positive rotation is clockwise, and positive offsets move right and down. Saved projects retain their edge mode. Older **UV Scale** nodes load as Transform.
- **Shapes** generates a single-channel mask. Choose **Circle**, **Square**, or **Line**. **Size** uses the shorter side of the canvas. **Size X** and **Size Y** set independent scales on top of it. **Softness** fades the edge inward and **Invert** swaps inside and outside.
  - **Circle** accepts 0 **Corners** for a smooth circle or 3–64 for a regular polygon. Use 3 for a triangle, 4 for a diamond, and 6 for a hexagon.
  - **Square** is axis-aligned. Adjust **Size X** or **Size Y** to make a rectangle.
  - **Line** has a **Vertical line** checkbox and **Thickness**. Size controls length, and Thickness sets width as a percentage of the length before the X/Y scales. Softness fades the two long sides, and the ends stay sharp.
  - Legacy Circle Mask nodes open as smooth shapes with their size, softness, inversion, and wires preserved. Reopening a project saved with Shapes requires 0.2.1 or later.
- **One Minus** inverts each connected value using `1 − x`. On **RGBA**, it inverts the three colors and preserves transparency. Enable **Invert alpha** to invert all four channels. An **RGB** input produces opaque color. A single channel or mask produces an inverted grayscale value, and signed or HDR values remain available to downstream nodes.
- **Posterize** turns a gradient into 2–64 discrete levels per channel. The default is six.
- **Add**, **Power**, **Multiply**, **Lerp**, **Subtract**, and **Divide** work on individual channels or masks. An RGB or RGBA bundle uses its R channel when dropped on a math input. Unconnected inputs accept numeric constants. Multiply combines a channel with a mask pixel by pixel. Power with exponent 2 maps 0.5 to 0.25 and 2 to 4. Lerp uses A at Alpha 0 and B at Alpha 1. It also lets Alpha extrapolate beyond that range.

## Checking tiles

Click **3×3** in Preview to see nine copies without changing the export. Start with a tileable texture, **Size 100%** and **Rotation 0°**. Try small positive and negative offsets. In either wrapping mode, an offset of 100% returns each texel to its starting position.

- **Seamless** is the default for new Transform nodes. It wraps both axes. When rotation or size leaves a partial tile, it also blends opposite sides within the outer 1/16 of the affected edges. A pure offset or a whole number of repeats needs no extra blending.
- **Repeat** wraps the source without edge blending. Choose it for exact mask values when a partial repeat is intentional. A partial repeat can leave a visible join.
- **Clamp** clears pixels outside the source. Switch a saved Transform from Clamp to Seamless if moving a texture leaves an empty strip.

An existing seam in the source can still show up after a move. Check the original in **3×3** before adjusting Transform.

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
