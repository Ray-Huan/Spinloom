"""Convert a COLMAP textured PLY to a self-contained, Y-up glTF 2.0 mesh."""
from dataclasses import dataclass
from io import BytesIO
import json
import struct

import numpy as np
from PIL import Image
from plyfile import PlyData

# A right-handed east, north, up coordinate becomes X, -Z, Y respectively.
Y_UP = np.array([[1., 0., 0.], [0., 0., 1.], [0., -1., 0.]])


def fit_similarity(source, target):
    """Least-squares similarity from paired control points. Do not allow reflection."""
    x, y = np.asarray(source, dtype=float), np.asarray(target, dtype=float)
    if x.shape != y.shape or x.ndim != 2 or x.shape[1] != 3 or len(x) < 3:
        raise ValueError("Specify at least three matching XYZ control pairs.")
    if not np.isfinite(x).all() or not np.isfinite(y).all():
        raise ValueError("Control coordinates must be finite.")
    a, b = x - x.mean(0), y - y.mean(0)
    if min(np.linalg.matrix_rank(a), np.linalg.matrix_rank(b)) < 2:
        raise ValueError("Control points must not be collinear.")
    u, s, vt = np.linalg.svd(b.T @ a)
    signs = np.array([1., 1., np.sign(np.linalg.det(u @ vt))])
    rotation = (u * signs) @ vt
    scale = (s @ signs) / (a * a).sum()
    translation = y.mean(0) - scale * (rotation @ x.mean(0))
    errors = np.linalg.norm(scale * (x @ rotation.T) + translation - y, axis=1)
    return {"matrix": rotation.tolist(), "scale": float(scale), "translate": translation.tolist(),
            "rms": float(np.sqrt((errors ** 2).mean())), "maxError": float(errors.max())}


def placement(spec):
    if 'controls' in spec:
        pairs = spec['controls']
        limit = spec.get('maxControlError')
        spec = fit_similarity([p['photo'] for p in pairs], [p['world'] for p in pairs])
        print(f"Control residuals in project units: RMS {spec['rms']:.4f}, maximum {spec['maxError']:.4f}")
        if limit is not None and (not np.isfinite(limit) or limit < 0 or spec['maxError'] > limit):
            raise ValueError("Control residual exceeds tolerance. Check correspondences.")
        for pair in pairs:
            if 'tolerance' in pair:
                expected = np.dot(spec['matrix'], pair['photo']) * spec['scale'] + spec['translate']
                if not np.isfinite(pair['tolerance']) or np.linalg.norm(expected - pair['world']) > pair['tolerance']:
                    raise ValueError("Point residual exceeds its tolerance.")
    r = np.array(spec['matrix'], dtype=float)
    t = np.array(spec['translate'], dtype=float)
    s = float(spec['scale'])
    if r.shape != (3, 3) or t.shape != (3,) or not np.isfinite(t).all() or not np.isfinite(s) or s <= 0:
        raise ValueError("Expected a 3x3 rotation, a positive scale and XYZ translation.")
    if not np.isfinite(r).all() or not np.allclose(r @ r.T, np.eye(3), atol=1e-5) or np.linalg.det(r) < 0:
        raise ValueError("Placement needs a proper rotation without shear or reflection.")
    return Y_UP @ r * s, Y_UP @ t


def xyz(vertices):
    return np.column_stack([vertices[k] for k in ('x', 'y', 'z')])


def jpeg(path, max_size, quality, reserve=False):
    with Image.open(path) as im:
        im.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
        output = BytesIO()
        image = im.convert("RGB")
        if reserve:
            padded = Image.new('RGB', (image.width, image.height + 32), 'white')
            padded.paste(image)
            image = padded
        image.save(output, "JPEG", quality=quality, optimize=True)
        return output.getvalue()


@dataclass
class Surface:
    name: str
    points: np.ndarray
    normals: np.ndarray
    uv: np.ndarray
    indices: np.ndarray
    texture: bytes
    colors: np.ndarray | None = None


def read_surface(folder, name, matrix, offset, size=3072, flip=True, colors=None):
    """Keep one vertex for each distinct (position index, UV) at texture seams."""
    mesh = PlyData.read(folder / 'mesh.ply', known_list_len={
        'face': {'vertex_indices': 3, 'texcoord': 6}
    })
    points = xyz(mesh['vertex']) @ matrix.T + offset
    faces = np.asarray(mesh['face']['vertex_indices'].tolist(), dtype=np.int32)
    uv = np.asarray(mesh['face']['texcoord'].tolist(), dtype=np.float32).reshape(-1, 2)
    if not len(faces) or faces.min() < 0 or faces.max() >= len(points) or not np.isfinite(points).all():
        raise ValueError("Invalid COLMAP surface or vertex indices.")
    if not np.isfinite(uv).all() or uv.min() < -0.001 or uv.max() > 1.001:
        raise ValueError("Texture coordinates outside the atlas.")
    # Simplification can collapse a triangle to a line or repeat a face.
    # Drop the matching UV triplets too, keeping the first face's winding.
    a, b, c = points[faces.T]
    keep = (np.linalg.norm(np.cross(b-a, c-a), axis=1) > 0)
    _, first = np.unique(np.sort(faces, axis=1), axis=0, return_index=True)
    chosen = np.sort(first[keep[first]])
    if not len(chosen):
        raise ValueError("No non-degenerate triangles in the surface.")
    if len(chosen) < len(faces):
        print(f"{name}: skipped {len(faces)-len(chosen)} duplicate or zero-area triangles.")
        faces = faces[chosen]
        uv = uv.reshape(-1, 6)[chosen].reshape(-1, 2)
    # COLMAP assigns six zeroes to faces for which no photo was visible.
    # Multiply a white texel by the original mesh colors on those faces only.
    missing = np.all(uv.reshape(-1, 6) == 0, axis=1)
    fallback = colors is not None and missing.any()
    texture = jpeg(folder / 'texture.png', size, 87, fallback)
    if flip:
        uv[:, 1] = 1 - uv[:, 1]
    if fallback:
        source = PlyData.read(colors)['vertex']
        if len(source) != len(points) or not np.allclose(xyz(source), xyz(mesh['vertex'])):
            raise ValueError('Color source must be the same mesh before texturing.')
        rgb = np.column_stack([source[c] for c in ('red','green','blue')]) / 255.
        linear = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)
        with Image.open(BytesIO(texture)) as atlas:
            uv[:, 1] *= (atlas.height - 32) / atlas.height
            uv[missing.repeat(3)] = [.5, 1 - 16 / atlas.height]
        print(f"{name}: {missing.sum():,} faces use reconstructed vertex colors.")
    normals = np.zeros_like(points)
    a, b, c = points[faces.T]
    cross = np.cross(b-a, c-a)
    for column in faces.T:
        np.add.at(normals, column, cross)
    length = np.linalg.norm(normals, axis=1)
    valid = length > 1e-12
    normals[valid] /= length[valid, None]
    normals[~valid] = [0., 1., 0.]
    keys = np.column_stack([faces.ravel(), np.rint(np.clip(uv, 0, 1) * 65535)]).astype(np.int32)
    unique, indices = np.unique(keys, return_inverse=True, axis=0)
    vertices = unique[:, 0]
    tint = None
    if fallback:
        tint = np.full((len(vertices), 4), 255, dtype='u1')
        ids = np.unique(indices.ravel()[missing.repeat(3)])
        tint[ids, :3] = np.rint(255 * linear[vertices[ids]])
    return Surface(name, points[vertices], normals[vertices], unique[:, 1:], indices.ravel(), texture, tint)


def glb(surfaces):
    root = {
        'asset': {'version': '2.0', 'generator': 'Spinloom'},
        'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'accessors': [],
        'bufferViews': [], 'buffers': [], 'textures': [], 'images': [], 'materials': [],
        'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071}],
    }
    data = bytearray()

    def buffer(payload, target=None):
        view = {'buffer': 0, 'byteOffset': len(data), 'byteLength': len(payload)}
        if target:
            view['target'] = target
        root['bufferViews'].append(view)
        data.extend(payload)
        data.extend(b'\0' * (-len(data) % 4))
        return len(root['bufferViews']) - 1

    def accessor(array, kind, component, target=34962, **extras):
        root['accessors'].append({
            'bufferView': buffer(array.tobytes(), target), 'type': kind, 'componentType': component,
            'count': len(array), **extras
        })
        return len(root['accessors']) - 1

    for i, mesh in enumerate(surfaces):
        p = mesh.points.astype('<f4')
        attrs = {
            'POSITION': accessor(p, 'VEC3', 5126, min=p.min(0).tolist(), max=p.max(0).tolist()),
            'NORMAL': accessor(mesh.normals.astype('<f4'), 'VEC3', 5126),
            'TEXCOORD_0': accessor(mesh.uv.astype('<u2'), 'VEC2', 5123, normalized=True)
        }
        if mesh.colors is not None:
            attrs['COLOR_0'] = accessor(mesh.colors, 'VEC4', 5121, normalized=True)
        small = len(p) < 65536
        indices = accessor(mesh.indices.astype('<u2' if small else '<u4'), 'SCALAR', 5123 if small else 5125, 34963)
        root['images'].append({'bufferView': buffer(mesh.texture), 'mimeType': 'image/jpeg'})
        root['textures'].append({'sampler': 0, 'source': i})
        root['materials'].append({
            'name': mesh.name, 'doubleSided': True,
            'pbrMetallicRoughness': {'baseColorTexture': {'index': i}, 'metallicFactor': 0, 'roughnessFactor': .95}
        })
        root['meshes'].append({'primitives': [{'attributes': attrs, 'indices': indices, 'material': i}]})
        root['nodes'].append({'name': mesh.name, 'mesh': i})
        root['scenes'][0]['nodes'].append(i)
    root['buffers'].append({'byteLength': len(data)})
    text = json.dumps(root, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    return (struct.pack('<4s4I', b'glTF', 2, len(text) + len(data) + 28, len(text), 0x4e4f534a)
            + text + struct.pack('<2I', len(data), 0x004e4942) + data)
