# Spinloom

Turn a ring of photos into a moving 3D shot, or direct a fly-through of a Gaussian scan. Save the model, camera path and editor in one offline HTML file.

[Open Splat Cinema](https://ray-huan.github.io/Spinloom/splat.html?lang=en) · [Create a tour](https://ray-huan.github.io/Spinloom/tour.html?lang=en) · [Explore the campus](https://ray-huan.github.io/Spinloom/campus.html?lang=en) · [Open the studio](https://ray-huan.github.io/Spinloom/?lang=en) · [Offline downloads](https://github.com/Ray-Huan/Spinloom/releases/latest) · [中文](README.md)

## Refine splats from photos

[![Compare surface sampling and the refined camera with the split view](docs/refine.png)](https://ray-huan.github.io/Spinloom/camera.html?lang=en)

[Rotate the S / 01 camera](https://ray-huan.github.io/Spinloom/camera.html?lang=en) or press Space for a full turn. The studio trained this model in the browser on 24 original renders. Playback needs WebGL 2 and a Web Worker.

1. Open the [studio](https://ray-huan.github.io/Spinloom/?lang=en). Try the built-in camera, or load your own photos, check the cutouts and build a mesh.
2. Choose **Refine splats → Start training**. Quick uses 32,768 splats and Fine uses 65,536. WebGPU adjusts their positions, shapes, opacity and view-dependent colour on your device. Cancelling a new run keeps your last successful result.
3. Drag the divider or choose **Compare to photo**. Open the result in Splat Cinema, or save an editable **HTML** project or a **PLY** with first-order spherical harmonics. Save before changing photos, rebuilding or leaving the page.

Training requires a WebGPU adapter. **Export → Splat Cinema** also works without WebGPU. Orthographic captures open with parallel projection, with an option to switch to perspective in the camera editor.

The split view reports the foreground mean absolute RGB error for one input view on a 0–255 scale. We also rendered 24 unseen views halfway between the training angles in Blender. At matched poses, the average error was **18.53** for direct surface sampling and **4.40** after refinement. This [comparison](tests/novel_views.py) covers fully opaque pixels in 640 × 640 views of the sample camera. It does not measure dimensional accuracy. Occlusion and camera alignment still affect reconstruction.

## Direct a shot

[![Cape Ember, a miniature lighthouse with a five-view camera path](docs/splat.png)](https://ray-huan.github.io/Spinloom/splat.html?lang=en)

Press Space to play **Cape Ember**. Double-click the lantern to move the orbit centre, zoom in, then choose **Edit path → Make orbit**. You can also [download the 14-second 1080p film](https://github.com/Ray-Huan/Spinloom/releases/download/v0.2.0/Cape-Ember.mp4).

1. **Starting with photos?** Build a model in the [studio](https://ray-huan.github.io/Spinloom/?lang=en) and choose **Export → Splat Cinema**. Open the downloaded HTML to edit the orbit. The studio samples oriented splats on the textured mesh. They inherit the limitations of silhouette reconstruction.
2. **Already have a scan?** Drop one `.splat` or `.ply` into [Splat Cinema](https://ray-huan.github.io/Spinloom/splat.html?lang=en). Change the up axis if needed. Right-drag to pan, pinch to zoom or double-click to move the pivot.
3. Frame a view, then insert it after the selected key or update the key in place. Reorder up to 24 views, set the field of view and defocus, and choose a duration of 2–60 seconds. Check framing in landscape, portrait or square. Loop connects the final view to the first.

Export editable **HTML**, a clean **PNG** or a fixed-colour **.splat** model. Silent movies render one frame at a time at 24 fps. The editor uses H.264 in MP4 when supported and can also encode WebM. Without a compatible encoder, stills and offline HTML remain available. Work stays in the current tab until you export it.

The editor needs WebGL 2 and a Web Worker. Open `.splat` files (32 bytes per point), SuperSplat compressed PLY, or PLY 1.0 in ASCII or either binary byte order. 3DGS models support spherical harmonic degrees 0–3. HTML keeps quantized view-dependent colour. RGB point clouds need `x y z red green blue` properties in any order. The viewer estimates point radii and ignores mesh faces.

Files can contain up to one million points and 384 MiB, subject to available memory and texture limits. In ASCII files, use one vertex per line, up to 64 KiB per line. For invalid values or missing columns, count from the first vertex to find the reported record. A failed import keeps the previous scene and camera path.

Cape Ember is a [procedural miniature](scripts/make_headland.py) made of 182,760 splats. A separate backdrop renders the sky, sea and reflections and is off by default for imports.

## Walk through a miniature campus

[![The library and observatory reconstructed from rendered images](docs/campus.png)](https://ray-huan.github.io/Spinloom/campus.html?lang=en)

Choose **Walk** to start outside the library. Drag to look around, move with WASD or the on-screen controls and press Escape to return. Select a building and click a reference image under **Compare** to revisit the camera position. The GLB button saves both textured meshes without the map.

The campus is fictional. COLMAP reconstructed each building from 68 original Blender renders. The two meshes contain 69,748 triangles in total. Paths, lamps and trees are a separate illustrative layer. A separate local trial used 228 real images of Gerrard Hall and South Building from the [COLMAP datasets](https://colmap.github.io/datasets.html). Those images and their meshes are excluded from this distribution.

## Connect rooms with hotspots

Open [Tide Gallery](https://ray-huan.github.io/Spinloom/tour.html?lang=en) and follow the circles to explore a fictional building rendered with [Blender](scripts/render_gallery.py).

Import stitched 2:1 panoramas up to 8192 × 4096. Center a doorway, choose a destination and add a hotspot. Add a link back from the other room for a round trip. Export a single HTML file for offline viewing or import it again to keep editing. Images stay in your browser. Check the pictures and titles for personal details before sharing.

## Photograph an object

[![The studio reconstructs a camera from a ring of 24 images](docs/studio.png)](https://ray-huan.github.io/Spinloom/?lang=en)

1. Fix the camera in place. Rotate a rigid object against a plain background in 12–36 equal steps. A video of one steady turn works too.
2. Drop the files into the studio. Images are sorted by filename. For a video, choose the start and end of one rotation and sample 12–60 frames.
3. Open **Mask** to check the foreground. Brush in missing parts, erase the background and set the rotation direction and elevation.
4. Build the mesh, inspect the weakest silhouette match, then download a GLB or a single HTML viewer.

Photo spin supports 2–72 views and preserves the appearance of reflective objects. The mesh tool needs 4–72 views. It intersects silhouette volumes, extracts a surface, then projects photos onto it. Hidden recesses, fine relief and the underside can be inaccurate. The fit score measures the overlap of projected and input masks. A calibrated sequence can include its Middlebury camera file.

If a handle or thin column breaks, inspect the weakest silhouette and repair missing foreground. In **Advanced**, try **Relax the most restrictive view at each point**. Rebuild and check the sides. A low colour tolerance can leave parts of the background attached.

The studio processes images in the browser. No account, API key or upload is required. Use a modern browser with Web Workers, OffscreenCanvas and WebGL. Exported HTML contains visible image data. Inspect it before sharing.

## Reconstruct a building

Photograph the facade from changing positions. Keep substantial overlap between adjacent images and include both walls when turning a corner. Organize one building per input folder, grouping photos with shared camera intrinsics into subfolders.

Install the [COLMAP 4.2.1 executable](https://colmap.github.io/install.html), Node.js 20 or newer and Python 3.11. Use a virtual environment for Python. Run these commands from the repository root.

```sh
npm ci
npm run check
python -m pip install -r scene/requirements.txt
python scene/reconstruct.py photos/library out/check --sparse
python scene/reconstruct.py photos/library out/library --title Library
```

The first reconstruction runs a CPU-only sparse check. The second builds a dense textured mesh with CUDA. Open `index.html` in the chosen output folder. The dense run also produces `index.glb`. An interrupted run can reuse completed steps with `--resume` and the same input and quality options. Use a separate folder for each run. Reference images, intermediate files, logs and the camera database stay in the working folder.

Each connected component has an arbitrary scale. The command selects the largest component and reports its registered camera count. To place buildings together, pair at least three non-collinear 3D control points per building with local east, north, up coordinates. Reserve independent checkpoints to verify the result. The [scene guide](scene/README.md) includes JSON examples and the [miniature script](scene/miniature.py) shows how to place both buildings, add a walking area and package the viewer.

## Rebuild and test

Open `docs/splat.html`, `docs/index.html`, `docs/tour.html` or `docs/campus.html` locally for a ready-to-use version. `npm run check` builds the studio and viewer templates and runs the Node tests. To regenerate the campus, run the following from the repository root. The first two commands need Blender 4.5's `bpy` module. Use a separate Python environment for rendering if needed.

```sh
python scripts/render_campus.py out/renders library
python scripts/render_campus.py out/renders observatory
python scene/reconstruct.py out/renders/library out/site/library --max-size 1024 --faces 40000
python scene/reconstruct.py out/renders/observatory out/site/observatory --max-size 1024 --faces 30000
python scene/miniature.py out/renders out/site out/campus.html
```

The lighthouse and camera share the same player. The build reads the trained model and camera path from `fixtures/camera/s-01.json` without retraining. To test camera alignment, packaging, downloads, keyboard input and narrow screens, run these commands.

```sh
python -m pip install playwright av numpy Pillow plyfile==1.1.5
python tests/test_scene.py
python -m playwright install chromium
python tests/browser.py
python tests/splat.py
python tests/tour.py
python tests/campus.py docs/campus.html
```

To exercise the encoders installed with Chrome, run `python tests/splat.py --channel chrome`. Regenerate the original lighthouse with `python scripts/make_headland.py out/headland.splat` using NumPy and SciPy.

Run the training test in Chrome with WebGPU. To reproduce the camera comparison, use Python with Blender 4.5's `bpy`, NumPy, Pillow and Playwright for the last two commands.

```sh
python tests/refine.py --channel chrome
python scripts/render_sample.py out/novel --count 48 --size 640 --samples 20
python tests/novel_views.py out/novel
```

## License

The code and original examples are available under the [MIT License](LICENSE). The scene viewer includes [Three.js](https://github.com/mrdoob/three.js) with its license embedded in the HTML. Movie encoding uses [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0). The relevant HTML files include its licence and a link to the exact source package. Install COLMAP separately. Check the rights for any source imagery and derivative models you plan to publish.
