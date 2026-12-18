"""Recover one overlapping photo set with COLMAP and publish it to a local HTML file."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
import sys

import numpy as np
from plyfile import PlyData, PlyElement
import pycolmap

from pack import assemble, TEMPLATE
from mesh import xyz


def signature(files, root):
    digest = sha256()
    for path in files:
        digest.update(path.relative_to(root).as_posix().encode())
        digest.update(b'\0')
        with path.open('rb') as f:
            while chunk := f.read(2**20):
                digest.update(chunk)
    return digest.hexdigest()


def write_json(path, content):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(content, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    tmp.replace(path)


def orientation(model):
    """Find the vertical common to level camera horizons, retaining an arbitrary scale."""
    frames = [model.image(k) for k in sorted(model.reg_image_ids())]
    rotations = np.array([im.cam_from_world().matrix()[:3, :3] for im in frames])
    up = -rotations[:, 1].mean(0)
    if np.linalg.norm(up) < 0.15:
        raise ValueError('Cannot infer up from these camera rolls. Use consistently upright photographs.')
    up /= np.linalg.norm(up)
    # A photographer looking up at one facade biases the mean camera up
    # toward the wall. Horizontal axes still lie in a common plane.
    _, spread, basis = np.linalg.svd(rotations[:, 0], full_matrices=False)
    vertical = basis[-1]
    if spread[1] > spread[0]*.08 and spread[2] < .35*spread[1] and abs(vertical @ up) > .65:
        up = vertical * np.sign(vertical @ up)
    center = np.median(np.array([p.xyz for p in model.points3D.values()]), axis=0)
    locations = np.array([frame.projection_center() for frame in frames])
    delta = center - locations.mean(0)
    north = delta if np.linalg.norm(np.cross(delta, up)) > .4 * np.median(
        np.linalg.norm(locations - center, axis=1)) else center - locations[0]
    east = np.cross(north, up)
    if np.linalg.norm(east) < 1e-6:
        east = np.cross(np.eye(3)[np.argmin(abs(up))], up)
    east /= np.linalg.norm(east)
    rotation = np.vstack((east, np.cross(up, east), up))
    return {'matrix': rotation.tolist(), 'scale': 1., 'translate': (-rotation @ center).tolist()}


def mesh_colors(surface, compact):
    """Restore RGB from the full surface when simplification dropped vertex attributes."""
    lengths = {'face': {'vertex_indices': 3}}
    dest = PlyData.read(compact, known_list_len=lengths)['vertex']
    channels = ['red', 'green', 'blue']
    if set(channels).issubset(dest.data.dtype.names):
        return compact
    from scipy.spatial import cKDTree
    original = PlyData.read(surface, known_list_len=lengths)['vertex']
    if not set(channels).issubset(original.data.dtype.names):
        raise ValueError('The dense surface has no RGB colors. Check the fusion output.')
    nearest = cKDTree(xyz(original)).query(xyz(dest), k=3)[1]
    colors = np.empty(len(dest), dtype=[(c, 'f4') for c in 'xyz'] + [(c, 'u1') for c in channels])
    for c in 'xyz':
        colors[c] = dest[c]
    for c in channels:
        colors[c] = np.rint(original[c][nearest].mean(1))
    path = compact.with_name('colors.ply')
    PlyData([PlyElement.describe(colors,'vertex')]).write(str(path))
    return path


def choose_model(folder):
    models = []
    for path in sorted(folder.iterdir()):
        if not (path / 'images.bin').is_file():
            continue
        model = pycolmap.Reconstruction(path)
        models.append((model.num_reg_images(), model.num_points3D(), path))
    if not models or max(models)[1] < 1 or max(models)[0] < 3:
        raise ValueError('No connected model. Try more overlapping photos with texture and parallax.')
    print('Recovered components:', ', '.join(f'{path.name} ({n} cameras)' for n, _, path in models))
    return max(models)[2]


def reconstruct(args):
    root, work = args.photos.resolve(), args.work.resolve()
    if not root.is_dir() or work.is_relative_to(root):
        raise ValueError('Provide an image folder and a separate output folder outside it.')
    if not TEMPLATE.is_file():
        raise ValueError('Run npm ci and npm run build before reconstruction.')
    executable = shutil.which(args.colmap)
    if not executable:
        raise ValueError('Install COLMAP 4.2.1 or pass --colmap /path/to/colmap.')
    files = sorted(p for p in root.rglob('*') if p.is_file() and
                   p.suffix.lower() in ('.jpg', '.jpeg', '.png', '.tif', '.tiff', '.bmp'))
    if len(files) < 4:
        raise ValueError('Need at least four overlapping JPG, PNG, BMP or TIFF photos.')
    work.mkdir(exist_ok=True, parents=True)
    manifest = work / 'progress.json'
    if any(work.iterdir()) and not (args.resume and manifest.exists()):
        raise ValueError('Use an empty output folder or --resume with a previous Spinloom run.')
    settings = dict(input=signature(files, root), size=args.max_size, faces=args.faces,
                    sparse=args.sparse, per_photo=args.per_photo, version=1)
    progress = {'settings': settings, 'done': []}
    if manifest.exists():
        progress = json.loads(manifest.read_text(encoding='utf-8'))
        if settings != progress['settings']:
            raise ValueError('Input or quality settings changed. Choose a fresh output directory.')
    write_json(manifest, progress)
    listing = work / 'photos.txt'
    listing.write_text(''.join(p.relative_to(root).as_posix() + '\n' for p in files), encoding='utf-8')

    def run(stage, **options):
        if stage in progress['done']:
            print('Reusing', stage, flush=True)
            return
        log = work / f'{stage}.log'
        command = [executable, stage, '--log_target', 'stderr']
        for key, val in options.items():
            command.extend(['--' + key.replace('__', '.'), str(val)])
        print(f'Running {stage} → {log.name}', flush=True)
        with log.open('wb') as output:
            result = subprocess.run(command, stdout=output, stderr=subprocess.STDOUT)
        if result.returncode:
            tail = log.read_text(encoding='utf-8', errors='replace').splitlines()[-6:]
            raise ValueError(f'COLMAP failed. Check {log}\n' + '\n'.join(tail))
        progress['done'].append(stage)
        write_json(manifest, progress)

    db, poses, dense = work / 'photos.db', work / 'poses', work / 'dense'
    poses.mkdir(exist_ok=True)
    dense.mkdir(exist_ok=True)
    gpu = int(not args.sparse)
    run('feature_extractor', image_path=root, database_path=db, image_list_path=listing,
        ImageReader__single_camera_per_folder=int(not args.per_photo),
        FeatureExtraction__max_image_size=1920, FeatureExtraction__num_threads=4,
        FeatureExtraction__use_gpu=gpu, SiftExtraction__max_num_features=6500)
    run('exhaustive_matcher', database_path=db, ExhaustiveMatching__block_size=40,
        FeatureMatching__num_threads=4, FeatureMatching__max_num_matches=18000,
        FeatureMatching__use_gpu=gpu)
    run('mapper', image_path=root, database_path=db, output_path=poses,
        Mapper__min_model_size=4, Mapper__num_threads=6)
    chosen = choose_model(poses)
    model = pycolmap.Reconstruction(chosen)
    n = model.num_reg_images()
    print(f'Selected {chosen.name}: {n}/{len(files)} registered, '
          f'{model.num_points3D():,} points, mean error {model.compute_mean_reprojection_error():.3f} px.')
    if n < len(files):
        print('Only the largest component will be shown. Inspect other components in poses/.', file=sys.stderr)
    run('image_undistorter', image_path=root, input_path=chosen, output_path=dense,
        output_type='COLMAP', max_image_size=args.max_size, num_patch_match_src_images=10,
        jpeg_quality=94, num_threads=3)
    names = sorted(model.image(k).name for k in model.reg_image_ids())
    refs = [names[i] for i in np.linspace(0, n-1, min(n, 6), dtype=int)]
    name = args.title or root.name
    block = {'name': name, 'workspace': 'dense', 'references': refs, 'placement': orientation(model)}
    if args.sparse:
        model.export_PLY(work / 'sparse.ply')
        block['cloud'] = 'sparse.ply'
    else:
        cloud, surface, compact = dense / 'fused.ply', dense / 'surface.ply', dense / 'compact.ply'
        run('patch_match_stereo', workspace_path=dense, workspace_format='COLMAP',
            PatchMatchStereo__max_image_size=args.max_size, PatchMatchStereo__geom_consistency=1,
            PatchMatchStereo__cache_size=1, PatchMatchStereo__num_threads=3,
            PatchMatchStereo__num_iterations=3, PatchMatchStereo__num_samples=8,
            PatchMatchStereo__window_step=2)
        run('stereo_fusion', workspace_path=dense, workspace_format='COLMAP', input_type='geometric',
            output_path=cloud, StereoFusion__max_image_size=args.max_size, StereoFusion__min_num_pixels=4,
            StereoFusion__use_cache=0, StereoFusion__check_num_images=25, StereoFusion__num_threads=3)
        if len(PlyData.read(cloud)['vertex']) < 100:
            raise ValueError('Too few fused points. Check camera coverage and focus.')
        run('poisson_mesher', input_path=cloud, output_path=surface, PoissonMeshing__depth=10,
            PoissonMeshing__trim=7, PoissonMeshing__num_threads=5)
        count = len(PlyData.read(surface, known_list_len={'face': {'vertex_indices': 3}})['face'])
        if not count:
            raise ValueError('Empty surface. Inspect the sparse model before increasing --max-size.')
        if count > args.faces:
            run('mesh_simplifier', input_path=surface, output_path=compact,
                MeshSimplification__target_face_ratio=args.faces/count, MeshSimplification__num_threads=3)
        else:
            compact = surface
        wrap = dense / 'wrap'
        wrap.mkdir(exist_ok=True)
        run('mesh_texturer', workspace_path=dense, input_path=compact, output_path=wrap,
            MeshTextureMapping__num_threads=3, MeshTextureMapping__texture_scale_factor=.56)
        block.update(surface='dense/wrap', cloud='dense/fused.ply')
        block['colors'] = mesh_colors(surface, compact).relative_to(work).as_posix()
    project = work / 'scene.json'
    if args.lang == 'zh':
        note = f'用了 {len(files)} 张照片中的 {n} 张。默认方向从相机估计，比例未知。点云为抽样显示。'
    else:
        note = f'{n} of {len(files)} photos registered. Orientation is approximate. Scale is arbitrary. Points are sampled.'
    write_json(project, {'title': name, 'lang': args.lang, 'blocks': [block], 'notes': [note]})
    assemble(project, work / 'index.html')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('photos', type=Path, help='One photo set, grouped by camera and lens in folders')
    cli.add_argument('work', type=Path, help='Dedicated output folder, separate from photos')
    cli.add_argument('--colmap', default='colmap', help='COLMAP 4.2.1 executable')
    cli.add_argument('--title', help='Display name, defaults to the input folder name')
    cli.add_argument('--lang', choices=['zh', 'en'], default='en')
    cli.add_argument('--max-size', type=int, default=1152, help='Longest dense image edge, in pixels')
    cli.add_argument('--faces', type=int, default=60000, help='Approximate triangle target')
    cli.add_argument('--per-photo', action='store_true', help='Allow different intrinsics in the same folder')
    cli.add_argument('--sparse', action='store_true', help='CPU only, make a point viewer without a mesh')
    cli.add_argument('--resume', action='store_true', help='Reuse completed stages and regenerate scene.json and outputs')
    args = cli.parse_args()
    if not 480 <= args.max_size <= 8192 or not 1000 <= args.faces <= 2000000:
        cli.error('Choose --max-size 480–8192 and --faces 1000–2000000.')
    try:
        reconstruct(args)
    except (OSError, ValueError, RuntimeError) as error:
        cli.error(str(error))


if __name__ == '__main__':
    main()
