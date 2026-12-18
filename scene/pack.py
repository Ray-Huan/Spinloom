"""Build a local 3D scene and a portable GLB from independently registered blocks."""
import argparse
import base64
import json
from pathlib import Path
import zlib

import numpy as np
from plyfile import PlyData
from mesh import glb, jpeg, placement, read_surface, xyz

TEMPLATE = Path(__file__).resolve().parents[1] / "out" / "scene.html"


def encode(data):
    return base64.b64encode(data).decode('ascii')


def pack_points(path, transform, limit):
    vertex = PlyData.read(path)['vertex']
    if not len(vertex):
        raise ValueError(f"No points in {path}.")
    source = xyz(vertex)
    if len(vertex) > limit:
        ids = np.sort(np.random.default_rng(47).choice(len(vertex), limit, replace=False))
    else:
        ids = np.arange(len(vertex))
    matrix, offset = transform
    cloud = source[ids] @ matrix.T + offset
    if not np.isfinite(cloud).all():
        raise ValueError("Non-finite point coordinates.")
    colors = np.column_stack([vertex[c][ids] for c in ('red', 'green', 'blue')]).astype('u1')
    lower, upper = cloud.min(0), cloud.max(0)
    scale = np.maximum(upper-lower, 1e-8) / 65535
    quantized = np.rint((cloud-lower)/scale).astype('<u2')
    return {
        'origin': lower.tolist(), 'step': scale.tolist(), 'count': len(cloud), 'total': len(vertex),
        'bytes': encode(zlib.compress(quantized.tobytes()+colors.tobytes(), 6))
    }


def camera_views(folder, transform, selection):
    import pycolmap
    matrix, offset = transform
    recon = pycolmap.Reconstruction(folder / 'sparse')
    wanted = {name: i for i, name in enumerate(selection)}
    poses, shots = [], []
    for idx in sorted(recon.reg_image_ids()):
        frame = recon.image(idx)
        centre = matrix @ frame.projection_center() + offset
        view = matrix @ frame.cam_from_world().matrix()[2, :3]
        view /= np.linalg.norm(view)
        poses.append(np.round(np.r_[centre, view], 5).tolist())
        if frame.name not in wanted:
            continue
        source = (folder / 'images' / frame.name).resolve()
        if not source.is_relative_to((folder / 'images').resolve()):
            raise ValueError('Camera file outside its image directory.')
        intrinsics = frame.camera.calibration_matrix()
        fov = 2 * np.arctan(frame.camera.height / (2*intrinsics[1,1]))
        shots.append((wanted[frame.name], {
            'pose': len(poses)-1, 'fov': float(np.degrees(fov)),
            'image': 'data:image/jpeg;base64,'+encode(jpeg(source, 896, 82))
        }))
    if len(shots) != len(selection):
        raise ValueError('Each reference photo must have one registered view.')
    return poses, [entry for _, entry in sorted(shots)]


def assemble(project, destination, template=TEMPLATE):
    config = json.loads(project.read_text(encoding='utf-8-sig'))
    parent = project.parent
    output = {
        'title': config['title'], 'lang': config.get('lang', 'en'),
        'notes': config.get('notes', []), 'sources': config.get('sources', []),
        'credit': config.get('credit'), 'blocks': [],
        'synthetic': bool(config.get('synthetic', False)), 'english': config.get('english'),
        'azimuth': float(config.get('azimuth', 23)), 'elevation': float(config.get('elevation', 25))
    }
    if 'map' in config:
        output['map'] = json.loads((parent/config['map']).read_text(encoding='utf-8-sig'))
    if 'walk' in config:
        walk = config['walk']
        if 'map' not in output or not walk.get('blocked'):
            raise ValueError('Walking requires a map and building boundaries.')
        if any(len(pair) != 2 for pair in (walk['start'], walk['towards'])) or walk['start'] == walk['towards']:
            raise ValueError('Set a distinct pair of XY coordinates for start and towards.')
        if any(len(ring)<3 or any(len(point)!=2 for point in ring) for ring in walk['blocked']):
            raise ValueError('Each blocked building needs at least three XY points.')
        output['walk'] = walk
    surfaces = []
    if not config.get('blocks'):
        raise ValueError('Supply at least one reconstructed block.')
    for block in config['blocks']:
        spec = block['placement']
        if isinstance(spec, str):
            spec = json.loads((parent/spec).read_text(encoding='utf-8-sig'))
        transform = placement(spec)
        data = {'name': block['name'], 'photos': int(block.get('photos', 0)),
                'estimate': block.get('estimate'), 'azimuth': block.get('azimuth', output['azimuth'])}
        if 'surface' in block:
            texture_size = int(block.get('textureSize', 3072))
            if not 256 <= texture_size <= 8192:
                raise ValueError('Use a texture size between 256 and 8192.')
            surface = read_surface(parent/block['surface'], block['name'], *transform, texture_size,
                                   block.get('flipV', True), parent/block['colors'] if 'colors' in block else None)
            data['slot'] = len(surfaces)
            data['faces'] = len(surface.indices) // 3
            surfaces.append(surface)
        if 'cloud' in block:
            limit = int(block.get('maxPoints', 90000))
            if not 1 <= limit <= 1000000:
                raise ValueError('Use a point budget from 1 to 1000000.')
            data['cloud'] = pack_points(parent/block['cloud'], transform, limit)
        if 'cloud' not in data and 'slot' not in data:
            raise ValueError('A block needs a cloud or a textured surface.')
        if 'workspace' in block:
            poses, shots = camera_views(parent/block['workspace'], transform, block.get('references', []))
            data.update(poses=poses, shots=shots, photos=len(poses))
        output['blocks'].append(data)

    markup = template.read_text(encoding='utf-8')
    if markup.count('__SCENE__') != 1:
        raise ValueError('Run npm run build to get a scene template.')
    destination.parent.mkdir(parents=True, exist_ok=True)
    if surfaces:
        binary = glb(surfaces)
        output["model"] = encode(zlib.compress(binary, 6))
        destination.with_suffix('.glb').write_bytes(binary)
        print(f"GLB {len(binary):,} bytes, {sum(len(s.indices)//3 for s in surfaces):,} triangles")
    payload = json.dumps(output, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
    markup = markup.replace('__SCENE__', payload.replace('<', r'\u003c').replace('>',r'\u003e').replace('&',r'\u0026'))
    destination.write_text(markup, encoding='utf-8', newline='\n')
    print(f"Viewer {destination} ({destination.stat().st_size:,} bytes)")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project', type=Path, help='Local project JSON')
    parser.add_argument('output', type=Path, help='Output HTML, also writes adjacent GLB when textured')
    parser.add_argument('--template', type=Path, default=TEMPLATE)
    args = parser.parse_args()
    if args.output.suffix.lower() != '.html':
        parser.error('Output must be an HTML file.')
    assemble(args.project, args.output, args.template)
