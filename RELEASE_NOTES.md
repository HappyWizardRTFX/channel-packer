# Channel Packer 0.2.4

## Clipboard images and One Minus

- Copy a picture in a web browser and press **Ctrl+V** in the graph. An Image node appears at the pointer, selected and ready to wire. Pasted textures also appear in Library. Normal paste remains available while editing a field.
- Pasted sources are stored under **Pictures → Channel Packer → Clipboard**. Repeat pastes share identical source files. Saving immediately after a paste waits for it to finish. Portable project copies include pasted images.
- **One Minus** applies `1 − x` per channel, including signed and HDR values. Connect RGBA to invert color while keeping transparency. Enable **Invert alpha** to invert the fourth channel too. Connect an individual channel to invert a mask. Hold **O** and left-click in the graph to create the node, or find it by searching for **Invert**. Its shortcut is configurable in Settings.

## Fixes in 0.2.3

- Saving and opening a project share the same 16 MiB limit. Oversized projects are rejected before the existing file is replaced. This also applies to portable copies.
- If the save dialog returns a different extension, the app checks and confirms the resulting .cpk destination before replacing it.
- Pending numeric and text edits are committed before checking for unsaved changes on close.
- Output's RGB and individual color views reflect the Straight alpha setting. JPEG displays opaque RGB and the A tab remains available for checking the graph mask.
- The development test runner uses Vitest 4.1.12 with the project's Vite 6 build.

## Features added in 0.2.2

- Shapes **Line** softens its long sides and keeps straight ends. Use **Vertical line** to switch orientation with one click.
- Every node header has a preview button. It highlights the pinned node and keeps its output visible while you select and edit other nodes. Press it again to return to following selection.
- Drag an inline number left or right to adjust it. Hold Shift to speed up. Ctrl-click a parameter or use its reset icon to restore the default. A drag is one undo step. The numeric field also accepts typing.
- **Radial Coordinates** adds **Twist** from 100% to 300%. The 100% setting preserves the existing polar mapping. Higher settings twist the interior and keep the rim fixed.
- **RGB** or **RGBA** connected to a math input now connects its **R** channel. Use the individual sockets to choose a different channel.
- **Straight alpha** shows raster images of the sampled texture channels and the resulting composite. The comparison illustrates how applying alpha twice darkens an edge.
- **Open** and **Save** are visible in the graph toolbar. **Save a Copy with Textures** creates a folder containing a regular project and the image files it needs. Keep the whole folder together when moving or sharing the copy.

## Windows installer

Download `Channel-Packer-0.2.4-x64-setup.exe` and verify it against `SHA256SUMS.txt`. Save open projects and close Channel Packer before upgrading. The Windows x64 installer is unsigned.

## Verification

The Windows build passed 39 Rust tests and 31 Vitest tests. These cover browser clipboard representations, binary transfer, undo and redo, immediate save and close, repeated or concurrent pastes, portable projects, and PNG export with transparency. An offscreen OpenGL ES check passed 80 numerical and displayed channel comparisons across five One Minus preview plans.

## Manual check

Use **Copy image** on a colorful picture in a browser. Point at the graph and press **Ctrl+V**. Connect the new Image node's RGBA pin to **One Minus**, then connect its RGBA output to **Output**. Check the complementary colors in Preview. For a transparent PNG, compare the A view with **Invert alpha** off and on. Save, reopen the project, and export a PNG.
