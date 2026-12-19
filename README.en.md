# Spinloom

Turn an object on a desk into a draggable photo spin, or walk through a campus reconstructed from overlapping images. Save a textured GLB for editing or a self-contained HTML file for sharing.

[Create a tour](https://ray-huan.github.io/Spinloom/tour.html?lang=en) · [Explore the campus](https://ray-huan.github.io/Spinloom/campus.html?lang=en) · [Open the studio](https://ray-huan.github.io/Spinloom/?lang=en) · [Offline downloads](https://github.com/Ray-Huan/Spinloom/releases/latest) · [中文](README.md)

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

Open `docs/index.html` or `docs/campus.html` locally for a ready-to-use version. `npm run check` builds the studio and viewer templates and runs the Node tests. To regenerate the campus, run the following from the repository root. The first two commands need Blender 4.5's `bpy` module. Use a separate Python environment for rendering if needed.

```sh
python scripts/render_campus.py out/renders library
python scripts/render_campus.py out/renders observatory
python scene/reconstruct.py out/renders/library out/site/library --max-size 1024 --faces 40000
python scene/reconstruct.py out/renders/observatory out/site/observatory --max-size 1024 --faces 30000
python scene/miniature.py out/renders out/site out/campus.html
```

Test camera alignment, packaging, downloads, keyboard input and narrow screens with the Python dependencies installed.

```sh
python tests/test_scene.py
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
python tests/campus.py docs/campus.html
```

## License

The code and original examples are available under the [MIT License](LICENSE). The scene viewer includes [Three.js](https://github.com/mrdoob/three.js) with its license embedded in the HTML. Install COLMAP separately. Check the rights for any source imagery and derivative models you plan to publish.
