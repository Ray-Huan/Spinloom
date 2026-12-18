"""Place two independent reconstructions using the render cameras, with a held-out check."""
import argparse
import json
from math import sin, cos, tau
from pathlib import Path

import numpy as np
import pycolmap

from mesh import fit_similarity
from pack import assemble


def courtyard():
    def rect(x0,y0,x1,y1):
        return [[x0,y0],[x1,y0],[x1,y1],[x0,y1]]

    paths = [[0,rect(*bounds)] for bounds in (
        (-35,-13,35,-10), (-12,-11,-8,1), (9,-11,13,-1), (.7,-21,3.3,16),
        (-26,13,23,15), (-26,-11,-24,13), (21,-11,23,14)
    )]
    paths.append([0,[[round(2+4.2*cos(a*tau/36),3),round(-11.5+4.2*sin(a*tau/36),3)]
                     for a in range(36)]])
    paths += [[1,rect(*bounds)] for bounds in ((-35,-23,35,-19),(-35,20,35,23),(-33,-19,-30,20))]
    trees = [(-29,-16),(-27,17),(-28,12),(-25,18),(-22,7),(-21,-6),(-21,-2),
             (-19,10),(-13,10),(-6,11),(-2,10),(-21,-16),(7,-16),
             (19,-16),(24,-16),(28,-14),(-28,4),(-28,-5),(-1.25,-6.2),(5,9),(11,10),
             (16,9),(19,6),(19,-5),(26,12),(26,8),(29,11),(30,5),(27,3),(28,-3),
             (5,18),(8,17),(15,18),(17,17),(24,17),(-11,18),(-15,17),(-20,18)]
    lamps = [(-22,-9),(-13,-9),(-7,-9),(-.5,-6),(4.6,-6),(8,-9),(14,-9),(20,-9),
             (-22,12),(-8,12),(0,12),(15,12),(19,12),(24,5),(24,-7)]
    return {'outline':[[-35,-23],[35,-23],[35,23],[-35,23]], 'paths':paths,
            'footprints':[], 'trees':trees, 'lamps':lamps}


def align(work, renders, part, title, offset, budget):
    model = pycolmap.Reconstruction(work / part / 'dense/sparse')
    intended = json.loads((renders / (part+'.json')).read_text(encoding='utf-8'))
    poses = {model.image(k).name:model.image(k).projection_center() for k in model.reg_image_ids()}
    if set(poses) != set(intended):
        raise ValueError(f'{part}: {len(poses)}/{len(intended)} registered. Check components before packing.')
    names = sorted(poses)
    fit = [k for i,k in enumerate(names) if i%4]
    check = names[::4]
    solution = fit_similarity([poses[k] for k in fit], [intended[k] for k in fit])
    r = np.array(solution['matrix'])*solution['scale']
    pred = np.array([poses[k] for k in check]) @ r.T + solution['translate']
    errors = np.linalg.norm(pred - np.array([intended[k] for k in check]), axis=1)
    print(f'{part}: {len(fit)} control views, {len(check)} held out. '
          f'Camera center error {np.sqrt(np.mean(errors**2)):.4f} RMS, max {errors.max():.4f}.')
    if errors.max() > .5:
        raise ValueError('Inconsistent camera recovery. Inspect the component and rerun.')
    solution['translate'] = (np.array(solution['translate']) + offset).tolist()
    settings = json.loads((work / part / 'scene.json').read_text(encoding='utf-8'))
    block = settings['blocks'][0]
    for key in ('workspace', 'surface', 'cloud', 'colors'):
        if key in block:
            block[key] = part + '/' + block[key]
    block.update(name=title, placement=solution, maxPoints=budget, textureSize=2048,
                 azimuth=27, references=[names[i] for i in (3,10,16,24,38,58)])
    return block


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('renders', type=Path, help='Parent of the two rendered photo sets')
    parser.add_argument('work', type=Path, help='Parent of the two completed reconstruction folders')
    parser.add_argument('output', type=Path, help='Output HTML path')
    args = parser.parse_args()
    blocks = [
        align(args.work, args.renders, 'library', '钟楼图书馆', [-10,3,0], 52000),
        align(args.work, args.renders, 'observatory', '天文台', [11,1,0], 40000)
    ]
    spec = {
        'title':'微缩校园 · 合成数据', 'lang':'zh', 'synthetic':True,
        'azimuth':17, 'elevation':22, 'map':'courtyard.json', 'blocks':blocks,
        'walk': {'start':[-10.8,-18.45], 'towards':[-10,3], 'rise':5.8, 'blocked':[
            [[-19.6,-1.5],[-12.6,-1.5],[-12.6,-4.9],[-7.4,-4.9],[-7.4,-1.5],[-.4,-1.5],[-.4,7.5],[-19.6,7.5]],
            [[5.1,-4.9],[8.5,-4.9],[8.5,-7.2],[13.5,-7.2],[13.5,-4.9],[16.9,-4.9],[16.9,6.9],[5.1,6.9]]
        ]},
        'notes':[
            '这是虚构的校园。两座建筑各由 68 张 Blender 渲染图重建。查看器里的三角面、贴图和点云均来自图像重建，未导入原始模型。',
            '先在三种高度环绕拍摄，用 COLMAP 分别计算机位和表面，再用部分已知机位对齐两组结果。树木、道路和路灯按示意图排布，可在图层中关闭。',
            '点选一座楼，打开「渲染图对照」查看输入图片。点击图片回到对应机位。GLB 包含两座楼，不含地图环境和参考图片。',
            '点「漫游」在地面观察。按 WASD 或左下角方向键移动，拖动环顾，Esc 退出。'
        ],
        'english': {
            'title':'Miniature campus · Synthetic images',
            'names':['Clocktower Library','Observatory'],
            'notes':[
                'A fictional campus. Each building was reconstructed from 68 Blender renders. The meshes, textures and point clouds come from the images. No original mesh is loaded.',
                'COLMAP recovered poses and surfaces independently from three camera rings per building. A subset of known camera centers aligns both models. Paths, trees and lamps are illustrative and can be hidden.',
                'Select a building and choose Compare. Click a render to match its viewpoint. The GLB includes both buildings without the map or reference images.',
                'Choose Walk for a ground-level view. Use WASD or the on-screen pad to move, drag to look and press Escape to leave.'
            ]
        },
        'sources':[{'title':'Spinloom · GitHub','url':'https://github.com/Ray-Huan/Spinloom/tree/main/scene'}]
    }
    for file, content in [('courtyard.json',courtyard()),('miniature.json',spec)]:
        (args.work/file).write_text(json.dumps(content, ensure_ascii=False, indent=2)+'\n',encoding='utf-8')
    assemble(args.work/'miniature.json', args.output)


if __name__=='__main__':
    main()
