"""Unit tests for scene placement, color fallback and the transport formats."""
import base64
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
import zlib

import numpy as np
from PIL import Image
from plyfile import PlyData, PlyElement

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scene'))
from mesh import fit_similarity, placement, Y_UP
from pack import assemble, pack_points

IDENTITY = {'matrix': np.eye(3).tolist(), 'scale': 1, 'translate': [0,0,0]}


class Controls(unittest.TestCase):
    def setUp(self):
        self.p = np.array([[0,0,0], [1,0,0], [0,1,0], [0,0,2]], float)
        self.q = self.p[:, [1,0,2]] * [-3.,3.,3.] + [12,14,23]

    def test_rotation_offset_and_world_axes(self):
        result = fit_similarity(self.p, self.q)
        self.assertAlmostEqual(result['scale'], 3.)
        self.assertLess(result['rms'], 1e-9)
        matrix, offset = placement(result)
        np.testing.assert_allclose(self.p @ matrix.T + offset, self.q @ Y_UP.T)

    def test_collinear_reflected_and_inconsistent(self):
        with self.assertRaises(ValueError):
            fit_similarity(self.p*0, self.q)
        for bad in (np.diag([-1,1,1]), np.diag([1,2,.5])):
            with self.assertRaises(ValueError):
                placement(dict(IDENTITY, matrix=bad))
        self.q[-1] += 3.
        pairs = [dict(photo=p, world=q) for p,q in zip(self.p,self.q)]
        with self.assertRaisesRegex(ValueError, "residual"):
            placement(dict(controls=pairs, maxControlError=.05))
        with self.assertRaisesRegex(ValueError, "residual"):
            placement(dict(controls=pairs[:-1]+[dict(pairs[-1],tolerance=.05)]))


class Scene(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        vertices = np.array([
            (0,0,0,150,75,5), (2,0,0,20,80,70), (0,1,0,120,35,210), (2,1,0,125,34,112)
        ], dtype=[(k,'f4') for k in 'xyz']+[(k,'u1') for k in ('red','green','blue')])
        faces = np.empty(4,dtype=[('vertex_indices','i4',(3,)),('texcoord','f4',(6,))])
        faces['vertex_indices'] = [[0,1,2],[1,3,2],[2,0,1],[0,1,1]]
        faces['texcoord'] = [[.2,.2,.5,.25,.75,.8],[0]*6,[0]*6,[0]*6]
        PlyData([PlyElement.describe(vertices,'vertex'),PlyElement.describe(faces,'face')]).write(
            str(self.root/'mesh.ply'))
        Image.new('RGB',(48,48),(170,80,40)).save(self.root/'texture.png')
        self.template = self.root/'template.html'
        self.template.write_text('<script type="application/json">__SCENE__</script>',encoding='utf-8')

    def test_sampled_points_have_correct_ranges_and_colors(self):
        cloud = pack_points(self.root/'mesh.ply', placement(IDENTITY), 4)
        self.assertEqual(cloud['count'],4)
        decoded = zlib.decompress(base64.b64decode(cloud['bytes']))
        xyz = np.frombuffer(decoded[:24],dtype='<u2').reshape(-1,3)*cloud['step']+cloud['origin']
        np.testing.assert_allclose(xyz, [[0,0,0],[2,0,0],[0,0,-1],[2,0,-1]],atol=1e-6)
        self.assertEqual(decoded[24:27],bytes([150,75,5]))
        self.assertEqual(pack_points(self.root/'mesh.ply',placement(IDENTITY),2)['count'],2)

    def test_multiple_blocks_keep_matching_mesh_slots_and_safe_markup(self):
        block = dict(name='Clock', surface='.', colors='mesh.ply', placement=IDENTITY)
        cloud = dict(name='Cloud', cloud='mesh.ply', placement=IDENTITY)
        title = '</script><script>alert(0)</script> & a title'
        project = self.root/'scene.json'
        project.write_text(json.dumps({'title':title,'blocks':[block,cloud,dict(block,name='Hall')]}))
        output = self.root/'result.html'
        assemble(project,output,self.template)
        text = output.read_text(encoding='utf-8')
        self.assertEqual(text.count('</script>'),1)
        payload = json.loads(text.split('>',1)[1].split('</script>')[0])
        self.assertEqual(payload['title'],title)
        self.assertEqual([p.get('slot') for p in payload['blocks']],[0,None,1])
        binary = output.with_suffix('.glb').read_bytes()
        self.assertEqual(zlib.decompress(base64.b64decode(payload['model'])),binary)
        magic,version,size,length,kind = struct.unpack_from('<4s4I',binary)
        self.assertEqual((magic,version,size,kind),(b'glTF',2,len(binary),0x4e4f534a))
        gltf = json.loads(binary[20:20+length])
        self.assertEqual([n['name'] for n in gltf['nodes']],['Clock','Hall'])
        for item in gltf['meshes']:
            primitive = item['primitives'][0]
            self.assertIn('COLOR_0',primitive['attributes'])
            self.assertEqual(gltf['accessors'][primitive['indices']]['count'],6)
        self.assertNotIn('uri',gltf['images'][0])


if __name__=='__main__':
    unittest.main()
