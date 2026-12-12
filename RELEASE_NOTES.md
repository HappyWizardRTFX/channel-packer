# Channel Packer 0.3.0

## Quick export and channel routing

- **Quick Export** and **Ctrl+E** use the last selected Output while you work on other nodes. Pick a different Output above the button or use **Ctrl+Shift+E** to export all of them.
- Choose **Save to** and check **Default for new outputs** to reuse a folder after restarting. Opened projects and portable copies keep their destinations.
- **Split Channels** (**B** + left click) extracts any one to four channels. **Combine Channels** (**V** + left click) remaps masks, fills, and inversions into one RGBA texture. Both shortcuts can be changed in Settings. Existing custom bindings take priority.
- New **Transform** nodes use **Seamless**. Fractional offsets sample across the seam even when resizing a source. Rotations or sizes that leave partial repeats get a narrow edge blend. Choose **Repeat** for unblended wrapping or **Clamp** for a clear border. Check joins with **3×3** in Preview.
- A channel that an output never reads can no longer change its resolution or block export because its file is missing.
- The app checks before overwriting an imported source texture, even with routine overwrite prompts disabled. A new file appearing after the check is protected from automatic replacement.

Projects with the new channel nodes require version 0.3.0 or later. Older projects retain their saved Transform edge modes. If a previous graph clips at the edges, choose **Seamless** or **Repeat** on the affected Transform.

## Clipboard images and One Minus in 0.2.4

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

Download `Channel-Packer-0.3.0-x64-setup.exe` and verify it against `SHA256SUMS.txt`. Save open projects and close Channel Packer before upgrading. The Windows x64 installer is unsigned.

## Verification

Automated checks cover folder preferences, output selection, overwrite protection, channel mapping, undo, project round trips, and exact PNG pixels after remapping and offset. Offscreen OpenGL ES checks cover signed fractional shifts, edge blending on square and rectangular tiles, wrap and clamp behavior, and the 3×3 preview.

## Manual check

1. Connect a seamless RGBA image to **Split Channels**. Leave **R** and **A** enabled. Connect those two masks to **G** and **R** in **Combine Channels**.
2. Connect Combine to **Transform** and Transform to **Output**. Select the RGB view and turn on **3×3**. Set Offset X to 12.5% and then 100%. The last setting should match 0%.
3. Pick **Save to**, check **Default for new outputs**, then select Transform and press **Ctrl+E**. Verify that the named Output exports a single texture.
4. Save the project, restart the app, and check the new Output's folder. Open the saved project to verify the wires and settings.
